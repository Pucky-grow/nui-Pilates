const api = require('../../services/api');
const http = require('../../utils/request');
const { bookingGroups, bookingDisplay, scheduleDisplay, typeLabels } = require('../../utils/member-booking');
const { bannerImageMode, presetBanner } = require('../../utils/banner-image');
const { courseImage, coachAvatar } = require('../../utils/visuals');
const { localDate, weekday } = require('../../utils/util');

Page({
  data: {
    banners: [], hotCourses: [], coaches: [], articles: [], studio: null, slogan: '让身体回到更舒展的状态',
    nextBooking: null, upcomingCount: 0, available: [], availableTotal: 0, days: [],
    selectedDate: '', dayCount: 0, expanded: false, planLoading: true, planError: '', contentError: ''
  },
  onShow() {
    if (http.ensureLogin()) return this.load();
  },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },
  load() { return Promise.all([this.loadPlans(), this.loadAvailability(), this.loadContent()]); },
  async loadPlans() {
    const request = this.planRequest = (this.planRequest || 0) + 1;
    try {
      const bookings = await api.myBookings();
      if (request !== this.planRequest) return;
      const upcoming = bookingGroups(bookings).upcoming;
      this.bookedScheduleIds = new Set(upcoming.map(item => item.scheduleId).filter(Boolean).map(String));
      this.setData({ nextBooking: upcoming.length ? bookingDisplay(upcoming[0]) : null, upcomingCount: upcoming.length });
      this.renderAvailability(this.chosenDate);
    } catch (_) {
      if (request === this.planRequest) this.setData({ nextBooking: null, upcomingCount: 0 });
    }
  },
  async loadAvailability() {
    const request = this.availabilityRequest = (this.availabilityRequest || 0) + 1;
    this.setData({ planLoading: true, planError: '' });
    try {
      const schedules = await api.schedules({ days: 7, onlyAvailable: true });
      if (request !== this.availabilityRequest) return;
      this.bookableSchedules = schedules.filter(item => item.bookable);
      this.renderAvailability(this.chosenDate);
      this.setData({ planLoading: false });
    } catch (error) {
      if (request !== this.availabilityRequest) return;
      this.bookableSchedules = null;
      this.setData({ planLoading: false, planError: error?.message || '课表暂时无法加载' });
    }
  },
  renderAvailability(selectedDate, expanded = this.data.expanded) {
    if (!this.bookableSchedules) return;
    const byDate = new Map();
    for (let offset = 0; offset < 7; offset++) byDate.set(localDate(offset), []);
    this.bookableSchedules.forEach(row => {
      if (!this.bookedScheduleIds?.has(String(row.id))) byDate.get(row.courseDate)?.push(row);
    });
    const days = Array.from(byDate, entry => ({
      date: entry[0], label: weekday(entry[0]), day: entry[0].slice(8), count: entry[1].length
    }));
    const date = byDate.has(selectedDate) ? selectedDate : (days.find(day => day.count) || days[0]).date;
    const rows = byDate.get(date);
    this.setData({
      days, selectedDate: date, expanded, dayCount: rows.length,
      availableTotal: days.reduce((total, day) => total + day.count, 0),
      available: (expanded ? rows : rows.slice(0, 2)).map(scheduleDisplay)
    });
  },
  selectDay(e) {
    this.chosenDate = e.currentTarget.dataset.date;
    this.renderAvailability(this.chosenDate, false);
  },
  toggleAvailability() { this.renderAvailability(this.data.selectedDate, !this.data.expanded); },
  loadContent() {
    const request = this.contentRequest = (this.contentRequest || 0) + 1;
    this.setData({ contentError: '' });
    return Promise.all([
      api.home().then(data => {
        if (request !== this.contentRequest) return;
        const hotCourses = new Map();
        (data.hotCourses || []).forEach(item => {
          if (item.enabled !== false && item.enabled !== 0 && item.courseId && item.courseName && !hotCourses.has(item.courseId)) {
            hotCourses.set(item.courseId, {
              ...item, courseCover: courseImage(item.courseName, item.courseCover),
              typeText: typeLabels[item.courseType] || ''
            });
          }
        });
        this.setData({
          banners: (data.banners || []).filter(item => item.imageUrl?.trim()).map(item => ({
            ...item, presetImage: presetBanner(item.imageUrl),
            signature: item.imageUrl === '/assets/banner/main.png' && (!item.title || item.title === '优仪普拉提')
          })),
          hotCourses: Array.from(hotCourses.values()),
          coaches: (data.coaches || [])
            .filter(item => item.enabled !== false && item.enabled !== 0 && item.coachId && item.coachName)
            .map(item => ({ ...item, avatar: coachAvatar(item.avatar), initial: Array.from(item.coachName.trim())[0] || '' })),
          articles: data.articles || []
        });
      }).catch(() => {
        if (request === this.contentRequest) this.setData({ contentError: '门店内容暂时无法加载' });
      }),
      api.studio().then(studio => {
        if (request === this.contentRequest && studio) this.setData({ studio, slogan: studio.slogan || this.data.slogan });
      }).catch(() => {})
    ]);
  },
  openBanner(e) {
    const banner = this.data.banners[e.currentTarget.dataset.index];
    const pages = { COURSE: 'course-detail', ARTICLE: 'article-detail', PACKAGE: 'package-detail' };
    const page = pages[banner?.linkType];
    if (page && /^\d+$/.test(banner.linkValue)) {
      wx.navigateTo({ url: '/pages/' + page + '/' + page + '?id=' + banner.linkValue });
    }
  },
  onBannerImageLoad(e) {
    const { id, image } = e.currentTarget.dataset;
    const index = this.data.banners.findIndex(item => String(item.id) === String(id) && item.imageUrl === image);
    const mode = bannerImageMode(e.detail);
    if (index >= 0 && this.data.banners[index].imageMode !== mode) {
      this.setData({ [`banners[${index}].imageMode`]: mode });
    }
  },
  onBannerImageError(e) {
    const { id, image } = e.currentTarget.dataset;
    this.setData({ banners: this.data.banners.filter(item => String(item.id) !== String(id) || item.imageUrl !== image) });
  },
  onCourseCoverError(e) {
    const { id, image } = e.currentTarget.dataset;
    const index = this.data.hotCourses.findIndex(item => String(item.courseId) === String(id) && item.courseCover === image);
    if (index < 0) return;
    const fallback = courseImage(this.data.hotCourses[index].courseName);
    if (image !== fallback) this.setData({ [`hotCourses[${index}].courseCover`]: fallback });
  },
  goCourse() {
    if (this.data.selectedDate) getApp().courseTabDate = this.data.selectedDate;
    wx.switchTab({ url: '/pages/course/course' });
  },
  openNextBooking() {
    const next = this.data.nextBooking;
    if (!next) return;
    if (next.canCheckin) {
      wx.navigateTo({ url: '/pages/booking-detail/booking-detail?id=' + next.id });
      return;
    }
    getApp().bookingTab = 'upcoming';
    wx.switchTab({ url: '/pages/booking/booking' });
  },
  goPrivate() { wx.navigateTo({ url: '/pages/private-booking/private-booking' }); },
  checkin() {
    const next = this.data.nextBooking;
    if (next?.canCheckin) wx.navigateTo({ url: '/pages/checkin/checkin?bookingId=' + next.id });
  },
  goSchedule(e) {
    const id = e.currentTarget.dataset.id;
    if (this.data.available.some(row => String(row.id) === String(id))) {
      wx.navigateTo({ url: '/pages/booking-confirm/booking-confirm?scheduleId=' + id });
    }
  },
  goCourseDetail(e) { wx.navigateTo({ url: '/pages/course-detail/course-detail?id=' + e.currentTarget.dataset.id }); },
  goCoaches() { wx.navigateTo({ url: '/pages/coach-list/coach-list' }); },
  goCoach(e) {
    const id = e.currentTarget.dataset.id;
    if (id) wx.navigateTo({ url: '/pages/coach-detail/coach-detail?id=' + id });
  },
  goArticle(e) { wx.navigateTo({ url: '/pages/article-detail/article-detail?id=' + e.currentTarget.dataset.id }); },
  goAbout() { wx.navigateTo({ url: '/pages/about/about' }); }
});

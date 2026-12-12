const api = require('../../services/api');
const { localDate, weekday } = require('../../utils/util');
const { scheduleDisplay, bookingGroups } = require('../../utils/member-booking');

Page({
  data: {
    schedules: [], loading: true, error: '', waitlistEnabled: false, days: [], dayIndex: 0,
    timeOfDay: '', difficulty: '', showFilters: false, filterSummary: '',
    times: [{ key: '', label: '不限时段' }, { key: 'MORNING', label: '上午' }, { key: 'AFTERNOON', label: '下午' }, { key: 'EVENING', label: '晚上' }],
    difficulties: [{ key: '', label: '不限难度' }, { key: 'BEGINNER', label: '入门' }, { key: 'JUNIOR', label: '初级' }, { key: 'INTERMEDIATE', label: '中级' }, { key: 'ADVANCED', label: '进阶' }]
  },
  onShow() {
    const app = getApp();
    if (app.courseTabDate) {
      this.selectedDate = app.courseTabDate;
      delete app.courseTabDate;
    }
    const generation = this.generation = (this.generation || 0) + 1;
    this.setData({ loading: true, error: '', schedules: [], days: [] });
    const bookings = app.globalData?.token ? api.myBookings().catch(() => []) : [];
    return Promise.all([api.bookingRules(), bookings]).then(([rules, rows]) => {
      if (generation !== this.generation) return;
      this.reserved = new Map(bookingGroups(rows).upcoming.map(row => [String(row.scheduleId), row.status]));
      const days = Array.from({ length: rules.advanceDays + 1 }, (_, i) => {
        const date = localDate(i);
        return { date, label: i === 0 ? '今天' : i === 1 ? '明天' : weekday(date), day: date.slice(8), month: Number(date.slice(5, 7)), year: date.slice(0, 4) };
      });
      const dayIndex = Math.max(0, days.findIndex(day => day.date === this.selectedDate));
      this.setData({ waitlistEnabled: rules.waitlistEnabled === true, days, dayIndex });
      return this.load();
    }).catch(error => {
      if (generation === this.generation) this.setData({ loading: false, error: error?.message || '预约规则加载失败，请重试' });
    });
  },
  load() {
    const day = this.data.days[this.data.dayIndex];
    if (!day) return this.onShow();
    this.selectedDate = day.date;
    const generation = this.generation = (this.generation || 0) + 1;
    this.setData({ loading: true, error: '', schedules: [] });
    return api.schedules({ date: day.date, days: 1, timeOfDay: this.data.timeOfDay || undefined, difficulty: this.data.difficulty || undefined })
      .then(items => {
        if (generation !== this.generation) return;
        const rank = item => item.bookable ? 0 : item.canWaitlist ? 1 : 2;
        const schedules = items.map(item => {
          const status = this.reserved.get(String(item.id));
          return {
            ...scheduleDisplay(item),
            bookedText: status === 'SIGNED_IN' ? '已签到' : status ? '已预约' : '',
            bookable: !status && item.bookable,
            canWaitlist: !status && this.data.waitlistEnabled && item.bookingStatus === 'FULL'
          };
        }).sort((left, right) => rank(left) - rank(right));
        this.setData({ schedules, loading: false });
      })
      .catch(error => { if (generation === this.generation) this.setData({ loading: false, error: error?.message || '场次加载失败，请重试' }); });
  },
  retry() { return this.data.days.length ? this.load() : this.onShow(); },
  toggleFilters() { this.setData({ showFilters: !this.data.showFilters }); },
  onDay(e) { this.setData({ dayIndex: Number(e.currentTarget.dataset.i) }); return this.load(); },
  onTime(e) { return this.applyFilters(e.currentTarget.dataset.v, this.data.difficulty); },
  onDifficulty(e) { return this.applyFilters(this.data.timeOfDay, e.currentTarget.dataset.v); },
  resetFilters() { return this.applyFilters('', ''); },
  applyFilters(timeOfDay, difficulty) {
    const timeLabel = timeOfDay && this.data.times.find(item => item.key === timeOfDay)?.label;
    const difficultyLabel = difficulty && this.data.difficulties.find(item => item.key === difficulty)?.label;
    this.setData({ timeOfDay, difficulty, filterSummary: [timeLabel, difficultyLabel].filter(Boolean).join(' · ') });
    return this.load();
  },
  goDetail(e) {
    const id = e.currentTarget.dataset.id;
    const schedule = this.data.schedules.find(row => String(row.id) === String(id));
    if (!schedule || this.data.loading || (!schedule.bookable && !schedule.canWaitlist)) return;
    wx.navigateTo({ url: '/pages/booking-confirm/booking-confirm?scheduleId=' + id });
  },
  goCourseDetail(e) {
    wx.navigateTo({ url: '/pages/course-detail/course-detail?id=' + e.currentTarget.dataset.cid });
  }
});

const api = require('../../services/api');
const http = require('../../utils/request');
const { bookingGroups, bookingDisplay } = require('../../utils/member-booking');
const { requestDisplay } = require('../../utils/private-request');

const statusText = {
  BOOKED: '已预约', SIGNED_IN: '已签到', COMPLETED: '已完成',
  CANCELLED: '已取消', NO_SHOW: '未到课', REFUNDED: '已退款'
};

Page({
  data: {
    tab: 'upcoming', nextBooking: null, upcoming: [], history: [], statusText, loading: true, error: '',
    privateRequests: [], privateMore: false, privateLoading: false, privateError: '', privateAction: false, privateActionError: ''
  },
  onShow() {
    if (!http.ensureLogin()) return;
    const app = getApp();
    if (app.bookingTab) {
      this.setData({ tab: app.bookingTab });
      delete app.bookingTab;
    }
    return this.reloadTab();
  },
  load() {
    const requestId = this.requestId = (this.requestId || 0) + 1;
    this.setData({ loading: true, error: '' });
    return api.myBookings().then(rows => {
      if (requestId !== this.requestId) return;
      const { upcoming, history } = bookingGroups(rows);
      const [nextBooking, ...later] = upcoming;
      this.bookingsLoaded = true;
      this.setData({
        nextBooking: nextBooking ? bookingDisplay(nextBooking) : null,
        upcoming: later.map(bookingDisplay),
        history: history.map(bookingDisplay),
        loading: false
      });
    }).catch(error => {
      if (requestId === this.requestId) this.setData({ loading: false, error: error?.message || '预约暂时无法加载' });
    });
  },
  reloadTab() { return this.data.tab === 'private' ? this.loadPrivateRequests() : this.load(); },
  onPullDownRefresh() { return this.reloadTab().finally(() => wx.stopPullDownRefresh()); },
  selectTab(e) {
    this.setData({ tab: e.currentTarget.dataset.tab });
    if (this.data.tab === 'private') return this.loadPrivateRequests();
    if (!this.bookingsLoaded) return this.load();
  },
  async loadPrivateRequests(append = false) {
    if (append && (this.data.privateLoading || !this.data.privateMore)) return;
    const page = append ? this.privatePage + 1 : 1;
    const request = this.privateLoad = (this.privateLoad || 0) + 1;
    this.setData({ privateLoading: true, privateError: '' });
    try {
      const result = await api.myPrivateRequests(page);
      if (request !== this.privateLoad) return;
      const rows = result.list.map(requestDisplay);
      this.privatePage = page;
      this.setData({ privateRequests: append ? this.data.privateRequests.concat(rows) : rows, privateMore: result.more });
    } catch (error) {
      if (request === this.privateLoad) this.setData({ privateError: error?.message || '私教申请暂时无法加载' });
    } finally {
      if (request === this.privateLoad) this.setData({ privateLoading: false });
    }
  },
  retryPrivateRequests() { return this.loadPrivateRequests(); },
  loadMoreRequests() { return this.loadPrivateRequests(true); },
  requestPrivateTime() { wx.navigateTo({ url: '/pages/private-request/private-request' }); },
  async confirmPrivate(e) {
    const row = this.data.privateRequests.find(item => String(item.id) === String(e.currentTarget.dataset.id));
    if (!row?.canConfirm || this.data.privateAction || this.data.privateLoading) return;
    this.setData({ privateAction: true, privateActionError: '' });
    try {
      const rules = await api.bookingRules();
      const payment = rules.bookingMode === 'FREE' ? '免费预约' : '将使用适用的课包';
      const content = [row.offer.courseName, row.offerTime, row.offer.coachName, payment].filter(Boolean).join('\n');
      const confirmed = await new Promise(resolve => wx.showModal({
        title: '确认私教预约', content, confirmText: '确认预约',
        success: result => resolve(result.confirm), fail: () => resolve(false)
      }));
      if (!confirmed) return;
      const result = await api.confirmPrivateRequest(row.id, row.version);
      wx.navigateTo({ url: '/pages/booking-success/booking-success?id=' + result.bookingId + '&private=1&fromRequest=1' });
    } catch (error) {
      this.setData({ privateActionError: error?.message || '预约失败，请重试' });
      await this.loadPrivateRequests();
    } finally {
      this.setData({ privateAction: false });
    }
  },
  async withdrawPrivate(e) {
    const row = this.data.privateRequests.find(item => String(item.id) === String(e.currentTarget.dataset.id));
    if (!row || !['PENDING', 'OFFERED'].includes(row.state) || this.data.privateAction || this.data.privateLoading) return;
    this.setData({ privateAction: true, privateActionError: '' });
    try {
      await api.withdrawPrivateRequest(row.id);
      await this.loadPrivateRequests();
    } catch (error) {
      this.setData({ privateActionError: error?.message || '撤回失败，请重试' });
    } finally {
      this.setData({ privateAction: false });
    }
  },
  goDetail(e) { wx.navigateTo({ url: '/pages/booking-detail/booking-detail?id=' + e.currentTarget.dataset.id }); },
  checkin() {
    const next = this.data.nextBooking;
    if (next?.canCheckin) wx.navigateTo({ url: '/pages/checkin/checkin?bookingId=' + next.id });
  },
  goAgain(e) { wx.navigateTo({ url: '/pages/course-detail/course-detail?id=' + e.currentTarget.dataset.cid }); },
  goCourse() { wx.switchTab({ url: '/pages/course/course' }); }
});

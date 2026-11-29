// pages/booking-detail/booking-detail.js —— 预约详情
const api = require('../../services/api');
const http = require('../../utils/request');
const { cancellationNotice } = require('../../utils/studio-ledger');
const { bookingDisplay, checkinOpensAt } = require('../../utils/member-booking');
const STATUS = { BOOKED: '已预约', SIGNED_IN: '已签到', COMPLETED: '已完成', CANCELLED: '已取消', NO_SHOW: '未到课', REFUNDED: '已退款' };

Page({
  data: { b: null, statusText: STATUS, cancelling: false, loading: true, error: '' },
  onLoad(options) {
    this.id = options.id;
  },
  onShow() {
    // 从签到/评价/取消返回时刷新, 保证状态最新
    if (!this.id || !http.ensureLogin()) return;
    this.visible = true;
    return this.load();
  },
  onHide() {
    this.visible = false;
    clearTimeout(this.checkinTimer);
  },
  onUnload() {
    this.onHide();
    this.requestId = (this.requestId || 0) + 1;
  },
  refreshCheckin() {
    if (!this.data.cancelling && !this.data.loading) return this.load();
  },
  scheduleCheckinRefresh(booking) {
    if (!this.visible || booking.status !== 'BOOKED' || booking.canCheckin) return;
    const opensAt = checkinOpensAt(booking);
    const untilOpen = opensAt - Date.now();
    if (!Number.isFinite(untilOpen) || untilOpen <= 0) return;
    this.checkinTimer = setTimeout(() => {
      if (!this.visible) return;
      if (Date.now() < opensAt) this.scheduleCheckinRefresh(booking);
      else this.refreshCheckin();
    }, Math.min(untilOpen + 500, 2147483647));
  },
  load() {
    clearTimeout(this.checkinTimer);
    const requestId = this.requestId = (this.requestId || 0) + 1;
    this.setData({ loading: true, error: '' });
    return api.bookingDetail(this.id).then(b => {
      if (requestId !== this.requestId) return;
      this.setData({ b: bookingDisplay(b, Date.now()), loading: false });
      this.scheduleCheckinRefresh(b);
    }).catch(error => {
      if (requestId === this.requestId) this.setData({ loading: false, error: error?.message || '预约详情加载失败' });
    });
  },
  cancel() {
    if (this.data.loading || this.data.error || this.data.cancelling || !this.data.b?.canCancel) return;
    this.setData({ cancelling: true });
    wx.showModal({
      title: '取消预约',
      content: '确定取消「' + (this.data.b.courseName || '') + '」的预约吗？' + cancellationNotice(this.data.b),
      success: r => {
        if (!r.confirm) { this.setData({ cancelling: false }); return; }
        api.cancelBooking(this.id).then(() => {
          wx.showToast({ title: '已取消', icon: 'success' });
          return this.load();
        }).catch(() => this.load()).finally(() => this.setData({ cancelling: false }));
      },
      fail: () => this.setData({ cancelling: false })
    });
  },
  checkin() { if (!this.data.loading && !this.data.error && this.data.b?.canCheckin) wx.navigateTo({ url: '/pages/checkin/checkin?bookingId=' + this.id }); },
  review() { wx.navigateTo({ url: '/pages/review/review?bookingId=' + this.id }); }
});

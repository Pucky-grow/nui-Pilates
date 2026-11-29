const api = require('../../services/api');
const http = require('../../utils/request');
const { scheduleDisplay } = require('../../utils/member-booking');

Page({
  data: {
    schedule: null, remark: '', showDetails: false, submitting: false, loading: true,
    error: '', loadError: '', bookingMode: '', waitlistEnabled: false
  },
  onLoad(options) { this.scheduleId = options.scheduleId; },
  onShow() {
    const request = this.loadRequest = (this.loadRequest || 0) + 1;
    this.setData({ schedule: null, loading: true, loadError: '' });
    return http.login().then(() => {
      if (request === this.loadRequest) return this.load();
    }).catch(error => {
      if (request === this.loadRequest) this.setData({ loading: false, loadError: error?.message || '登录失败，请重试' });
    });
  },
  load(keepError = false) {
    const request = this.loadRequest = (this.loadRequest || 0) + 1;
    this.setData({ schedule: null, loading: true, loadError: '', ...(keepError ? {} : { error: '' }) });
    return Promise.all([api.bookingRules(), api.scheduleDetail(this.scheduleId)])
      .then(([rules, schedule]) => {
        if (request === this.loadRequest) this.setData({
          schedule: scheduleDisplay(schedule), bookingMode: rules.bookingMode,
          waitlistEnabled: rules.waitlistEnabled === true, loading: false
        });
      })
      .catch(error => {
        if (request === this.loadRequest) this.setData({ loading: false, loadError: error?.message || '排课暂时无法读取' });
      });
  },
  retry() { return this.onShow(); },
  goCourse() { wx.switchTab({ url: '/pages/course/course' }); },
  toggleDetails() { this.setData({ showDetails: !this.data.showDetails }); },
  onRemark(e) { this.setData({ remark: e.detail.value }); },
  submit() {
    if (this.data.submitting || this.data.loading || !this.data.schedule?.bookable) return;
    this.setData({ submitting: true, error: '' });
    return api.createBooking({ scheduleId: Number(this.scheduleId), remark: this.data.remark })
      .then(result => {
        wx.showToast({ title: '预约成功', icon: 'success' });
        wx.redirectTo({ url: '/pages/booking-detail/booking-detail?id=' + result.bookingId });
      })
      .catch(error => { this.setData({ error: error?.message || '预约失败，请重试' }); return this.load(true); })
      .finally(() => this.setData({ submitting: false }));
  },
  joinWaitlist() {
    if (!this.data.waitlistEnabled || this.data.loading || this.data.submitting || this.data.schedule?.bookingStatus !== 'FULL') return;
    this.setData({ submitting: true, error: '' });
    return api.joinWaitlist(Number(this.scheduleId)).then(() => {
      wx.showToast({ title: '已加入候补', icon: 'success' });
      wx.navigateBack();
    }).catch(error => { this.setData({ error: error?.message || '候补失败' }); return this.load(true); })
      .finally(() => this.setData({ submitting: false }));
  }
});

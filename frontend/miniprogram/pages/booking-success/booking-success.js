const api = require('../../services/api');
const { bookingDisplay } = require('../../utils/member-booking');

Page({
  data: { bookingId: '', booking: null },
  onLoad(options) {
    this.setData({ bookingId: /^\d+$/.test(options.id || '') ? options.id : '' });
    this.privateBooking = options.private === '1';
    if (!this.data.bookingId) return;
    return api.bookingDetail(this.data.bookingId)
      .then(booking => this.setData({ booking: bookingDisplay(booking) }))
      .catch(() => {
        // 预约已成功，摘要不可用时仍可进入详情或继续约课。
      });
  },
  continueBooking() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
    } else if (this.privateBooking) {
      wx.redirectTo({ url: '/pages/private-booking/private-booking' });
    } else {
      wx.switchTab({ url: '/pages/course/course' });
    }
  },
  viewBooking() {
    if (this.data.bookingId) wx.redirectTo({ url: '/pages/booking-detail/booking-detail?id=' + this.data.bookingId });
  }
});

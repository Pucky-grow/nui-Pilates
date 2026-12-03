Page({
  data: { bookingId: '' },
  onLoad(options) {
    this.setData({ bookingId: /^\d+$/.test(options.id || '') ? options.id : '' });
    this.privateBooking = options.private === '1';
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

// pages/about/about.js —— 关于优仪
const api = require('../../services/api');
Page({
  data: { studio: null },
  onLoad() { api.studio().then(s => this.setData({ studio: s })); },
  call() {
    const phone = this.data.studio?.phone;
    if (!phone) {
      wx.showToast({ title: '联系电话待配置', icon: 'none' });
      return;
    }
    wx.makePhoneCall({ phoneNumber: phone });
  }
});

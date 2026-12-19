// pages/coach-list/coach-list.js —— 教练列表
const api = require('../../services/api');
const { coachAvatar } = require('../../utils/visuals');

Page({
  data: { coaches: [] },
  onShow() {
    api.coaches().then(list => this.setData({
      coaches: list.map(coach => ({ ...coach, avatar: coachAvatar(coach.avatar) }))
    }));
  },
  goDetail(e) {
    wx.navigateTo({ url: '/pages/coach-detail/coach-detail?id=' + e.currentTarget.dataset.id });
  }
});

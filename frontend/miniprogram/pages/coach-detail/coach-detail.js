const api = require('../../services/api');

const { coachAvatar } = require('../../utils/visuals');

Page({
  data: { coach: null, reviews: [], loading: true, error: '' },
  onLoad(options) {
    this.id = options.id;
    return this.load();
  },
  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const coach = await api.coachDetail(this.id);
      const specialties = Array.from(new Set((coach.specialties || '').split(/[,，、;；\n]+/).map(text => text.trim()).filter(Boolean)));
      const title = coach.title?.trim();
      const experience = coach.years > 0 ? '从业 ' + coach.years + ' 年' : '';
      this.setData({
        coach: {
          ...coach, avatar: coachAvatar(coach.avatar), specialties, introduction: coach.bio?.trim() || '',
          initial: Array.from(coach.name?.trim() || '教练').slice(0, 2).join(''),
          credentials: [title, experience].filter(Boolean).join(' · ')
        },
        loading: false
      });
    } catch (error) {
      this.setData({ loading: false, error: error?.message || '教练资料暂时无法加载' });
      return;
    }

    try {
      const result = await api.coachReviews(this.id);
      this.setData({ reviews: Array.isArray(result?.list) ? result.list : [] });
    } catch (_) {
      // 教练资料加载成功时仍可阅读和预约。
    }
  },
  onAvatarError() {
    this.setData({ 'coach.avatar': '' });
  },
  book() {
    wx.navigateTo({ url: '/pages/private-booking/private-booking?coachId=' + this.id });
  }
});

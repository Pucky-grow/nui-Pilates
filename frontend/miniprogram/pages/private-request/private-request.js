const api = require('../../services/api');
const http = require('../../utils/request');
const { localDate } = require('../../utils/util');
const { periods } = require('../../utils/private-request');

Page({
  data: {
    coaches: [], coachIndex: 0, periods, earliest: '', preferences: [], goal: '',
    loading: true, submitting: false, error: ''
  },
  onLoad(options) {
    this.requestedCoach = options.coachId;
    const earliest = localDate();
    this.setData({ earliest, preferences: [{ date: '', periodIndex: 0 }] });
    if (http.ensureLogin()) return this.load();
  },
  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const instructors = await api.coaches();
      const coaches = [{ id: null, name: '不限教练' }].concat(instructors);
      const coachIndex = Math.max(0, coaches.findIndex(coach => String(coach.id) === this.requestedCoach));
      this.setData({ coaches, coachIndex });
    } catch (error) {
      this.setData({ error: error?.message || '教练资料暂时无法加载' });
    } finally {
      this.setData({ loading: false });
    }
  },
  onCoach(event) { this.setData({ coachIndex: Number(event.detail.value) }); },
  onGoal(event) { this.setData({ goal: event.detail.value }); },
  onPreference(event) {
    const { index, field } = event.currentTarget.dataset;
    const value = field === 'periodIndex' ? Number(event.detail.value) : event.detail.value;
    this.setData({ ['preferences[' + index + '].' + field]: value });
  },
  addPreference() {
    if (this.data.submitting || this.data.preferences.length >= 3) return;
    this.setData({ preferences: this.data.preferences.concat({ date: '', periodIndex: 0 }) });
  },
  removePreference(event) {
    if (this.data.submitting || this.data.preferences.length < 2) return;
    this.setData({ preferences: this.data.preferences.filter((_, index) => index !== Number(event.currentTarget.dataset.index)) });
  },
  async submit() {
    if (this.data.loading || this.data.submitting || !this.data.coaches.length) return;
    const preferences = this.data.preferences.map(item => ({
      date: item.date, period: periods[item.periodIndex].value
    }));
    if (preferences.some(item => !item.date || item.date < localDate())) {
      this.setData({ error: '请选择每个备选时段的日期' });
      return;
    }
    if (new Set(preferences.map(item => item.date + ' ' + item.period)).size !== preferences.length) {
      this.setData({ error: '备选时段不能重复' });
      return;
    }
    this.setData({ submitting: true, error: '' });
    try {
      await api.requestPrivateLesson({
        coachId: this.data.coaches[this.data.coachIndex].id, preferences, goal: this.data.goal.trim()
      });
      getApp().bookingTab = 'private';
      wx.showToast({ title: '已提交申请', icon: 'success' });
      wx.switchTab({ url: '/pages/booking/booking' });
    } catch (error) {
      this.setData({ error: error?.message || '提交失败，请重试' });
    } finally {
      this.setData({ submitting: false });
    }
  }
});

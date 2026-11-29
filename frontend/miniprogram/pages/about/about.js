const api = require('../../services/api');

Page({
  data: { studio: null, loading: false, error: false },
  onLoad() { return this.load(); },
  async load() {
    if (this.data.loading) return;
    this.setData({ loading: true, error: false });
    try {
      const studio = await api.studio();
      this.setData({ studio });
    } catch {
      this.setData({ error: true });
    } finally {
      this.setData({ loading: false });
    }
  },
  call() {
    const phone = this.data.studio?.phone;
    if (phone) wx.makePhoneCall({ phoneNumber: phone });
  }
});

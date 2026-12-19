Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { brand: Boolean, title: String, english: String },
  data: { top: 24, height: 46, right: 104 },
  lifetimes: {
    attached() { this.measure(); }
  },
  pageLifetimes: {
    resize() { this.measure(); }
  },
  methods: {
    measure() {
      const { statusBarHeight, windowWidth } = wx.getWindowInfo();
      const menu = wx.getMenuButtonBoundingClientRect();
      const top = statusBarHeight || 0;
      const gap = menu.top - top;
      this.setData({
        top,
        height: menu.height && gap >= 0 ? menu.height + 2 * gap : 46,
        right: menu.left > 0 ? windowWidth - menu.left + 10 : 104
      });
    }
  }
});

// admin/banner-edit/banner-edit.js —— 新增/编辑 Banner
const api = require('../api');
const { imageContext, uploadManagedImage } = require('../managed-image');
const { bannerImageMode, presetBanner } = require('../../utils/banner-image');

const LINK_TYPES = [
  { v: 'NONE', label: '无跳转' },
  { v: 'COURSE', label: '课程' },
  { v: 'PACKAGE', label: '课包' },
  { v: 'ACTIVITY', label: '活动' },
  { v: 'ARTICLE', label: '文章' },
  { v: 'URL', label: '链接' }
];

Page({
  data: {
    id: null, imageUrl: '', title: '', subtitle: '', linkType: 'NONE', linkValue: '', sort: '0',
    status: 'ACTIVE', linkTypes: LINK_TYPES, linkIndex: 0, submitting: false, loading: false, error: '',
    uploading: false, uploadError: '', canRetryUpload: false, imageMode: 'aspectFit', previewFailed: false
  },
  onLoad(options) { this.id=options.id||null; if(this.id)this.load(); },
  onPullDownRefresh(){ if(this.id && !this.data.uploading && !this.data.submitting)this.load();else wx.stopPullDownRefresh(); },
  load() {
      this.setData({loading:true,error:''});
      return api.get('/api/coach-end/home/banners').then(list => {
        const b = list.find(x => x.id == this.id);
        if (!b) throw {message:'Banner 不存在，请返回列表刷新'};
        if (b) {
          const linkIndex = Math.max(0, LINK_TYPES.findIndex(t => t.v === b.linkType));
          this.setData({
            imageUrl: b.imageUrl || '', presetImage: presetBanner(b.imageUrl), imageMode: 'aspectFit', previewFailed: false,
            title: b.title || '', subtitle: b.subtitle || '',
            linkType: b.linkType || 'NONE', linkValue: b.linkValue || '',
            sort: String(b.sort == null ? 0 : b.sort), status: b.status || 'ACTIVE', linkIndex
          });
        }
      }).catch(err=>this.setData({error:err.message||'加载失败，请重试'})).finally(()=>{this.setData({loading:false});wx.stopPullDownRefresh();});
  },
  onImage() {
    if (this.data.uploading || this.data.loading || this.data.submitting) return;
    const context = imageContext();
    const sizeType = getApp().globalData.transport === 'cloudrun' ? 'original' : 'compressed';
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sizeType: [sizeType],
      success: result => {
        this.imageSelection = { context, file: result.tempFiles?.[0] };
        return this.retryImage();
      },
      fail: error => {
        if (!error.errMsg?.includes('cancel')) {
          this.imageSelection = null;
          this.setData({ uploadError: '无法选择图片，请检查相册权限', canRetryUpload: false });
        }
      }
    });
  },
  async retryImage() {
    const selection = this.imageSelection;
    if (!selection || this.data.uploading || this.data.loading || this.data.submitting) return;
    this.setData({ uploading: true, uploadError: '', canRetryUpload: false });
    try {
      const imageUrl = await uploadManagedImage(api, selection, { purpose: 'PUBLIC_ASSET' }, [1200, 900, 640, 480, 360]);
      this.imageSelection = null;
      this.setData({ imageUrl, presetImage: '', imageMode: 'aspectFit', previewFailed: false });
    } catch (error) {
      const canRetryUpload = Boolean(selection.file?.tempFilePath) && error.code !== 'UPLOAD_CONTEXT_CHANGED';
      if (!canRetryUpload) this.imageSelection = null;
      this.setData({ uploadError: error.message || '图片上传失败，请重试', canRetryUpload });
    } finally {
      this.setData({ uploading: false });
    }
  },
  onBannerImageLoad(e) {
    if (e.currentTarget.dataset.image !== this.data.imageUrl) return;
    const mode = bannerImageMode(e.detail);
    if (mode !== this.data.imageMode || this.data.previewFailed) this.setData({ imageMode: mode, previewFailed: false });
  },
  onBannerImageError(e) {
    if (e.currentTarget.dataset.image === this.data.imageUrl) this.setData({ previewFailed: true });
  },
  onLinkType(e) {
    const i = Number(e.detail.value);
    this.setData({ linkIndex: i, linkType: LINK_TYPES[i].v, linkValue: '' });
    wx.showToast({ title: '已切换跳转类型，请重新填写跳转值', icon: 'none' });
  },
  onInput(e) { const k = e.currentTarget.dataset.k; this.setData({ [k]: e.detail.value }); },
  onStatus(e) { this.setData({ status: e.detail.value ? 'ACTIVE' : 'DISABLED' }); },
  submit() {
    if (this.data.submitting || this.data.loading || this.data.error || this.data.uploading) return;
    if (!this.data.imageUrl) { wx.showToast({ title: '请上传Banner图片', icon: 'none' }); return; }
    const linkType = this.data.linkType;
    const linkValue = (this.data.linkValue || '').trim();
    if (linkType !== 'NONE') {
      if (!linkValue) { wx.showToast({ title: '请填写跳转值', icon: 'none' }); return; }
      if (linkType === 'URL') {
        if (!/^https?:\/\/.+/.test(linkValue)) { wx.showToast({ title: '链接需以 http(s):// 开头', icon: 'none' }); return; }
      } else if (!/^\d+$/.test(linkValue)) {
        wx.showToast({ title: '跳转值必须为数字ID', icon: 'none' });
        return;
      }
    }
    this.setData({ submitting: true });
    const body = {
      imageUrl: this.data.imageUrl, title: this.data.title, subtitle: this.data.subtitle,
      linkType: this.data.linkType, linkValue: linkValue,
      sort: Number(this.data.sort) || 0, status: this.data.status
    };
    const p = this.id ? api.put('/api/coach-end/home/banners/' + this.id, body) : api.post('/api/coach-end/home/banners', body);
    p.then(() => {
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 800);
    }).catch(() => this.setData({ submitting: false }));
  }
});

const api = require('../../api');
const { imageContext, uploadManagedImage } = require('../../managed-image');

Component({
  properties: { fields: { type: Array, value: [] }, value: { type: Object, value: {} }, disabled: { type: Boolean, value: false } },
  data: { rows: [], uploading: false, imageErrors: {}, uploadKey: '', uploadError: '', canRetryUpload: false },
  observers: { "fields,value": function(fields, value) {
    this.setData({ rows: (fields || []).map((f) => {
      const v = value[f.key];
      return { ...f, current: v === void 0 || v === null ? "" : v, index: Math.max(0, (f.options || []).findIndex((o) => String(o.value) === String(v))), selected: (f.options || []).find((o) => String(o.value) === String(v))?.label || (v === undefined || v === null || v === '' ? '请选择' : '当前值不在可选范围') };
    }) });
  } },
  methods: {
    input(e) {
      this.triggerEvent("change", { key: e.currentTarget.dataset.key, value: e.detail.value });
    },
    select(e) {
      const field = this.data.rows.find((f) => f.key === e.currentTarget.dataset.key);
      this.triggerEvent("change", { key: field.key, value: field.options[Number(e.detail.value)].value });
    },
    image(e) {
      const key = e.currentTarget.dataset.key;
      const field = this.data.rows.find(row => row.key === key);
      if (this.data.disabled || this.data.uploading || !field || field.readonly) return;
      const context = imageContext();
      const sizeType = getApp().globalData.transport === 'cloudrun' ? 'original' : 'compressed';
      wx.chooseMedia({
        count: 1, mediaType: ['image'], sizeType: [sizeType],
        success: result => {
          this.imageSelection = { key, context, file: result.tempFiles?.[0] };
          return this.retryImage();
        },
        fail: error => {
          if (!error.errMsg?.includes('cancel')) {
            this.imageSelection = null;
            this.setData({ uploadKey: key, uploadError: '无法选择图片，请检查相册权限', canRetryUpload: false });
          }
        }
      });
    },
    async retryImage() {
      const selection = this.imageSelection;
      if (!selection || this.data.disabled || this.data.uploading) return;
      const { key } = selection;
      const field = this.data.rows.find(row => row.key === key);
      if (!field || field.readonly) return;
      this.setData({ uploading: true, uploadKey: key, uploadError: '', canRetryUpload: false });
      this.triggerEvent('uploadstate', { uploading: true });
      try {
        const fields = { purpose: field.uploadPurpose || 'PUBLIC_ASSET' };
        if (field.ownerId) fields.ownerId = field.ownerId;
        const value = await uploadManagedImage(api, selection, fields);
        this.imageSelection = null;
        this.setData({ imageErrors: { ...this.data.imageErrors, [key]: false } });
        this.triggerEvent('change', { key, value });
      } catch (error) {
        const canRetryUpload = Boolean(selection.file?.tempFilePath) && error.code !== 'UPLOAD_CONTEXT_CHANGED';
        if (!canRetryUpload) this.imageSelection = null;
        this.setData({ uploadError: error.message || '图片上传失败，请重试', canRetryUpload });
      } finally {
        this.setData({ uploading: false });
        this.triggerEvent('uploadstate', { uploading: false });
      }
    },
    imageError(e) {
      this.setData({ imageErrors: {...this.data.imageErrors, [e.currentTarget.dataset.key]: true} });
    },
    imageLoaded(e) {
      this.setData({ imageErrors: {...this.data.imageErrors, [e.currentTarget.dataset.key]: false} });
    }
  }
});

const { MAX_NATIVE_FILE_BYTES } = require('../utils/transport');

function imageContext() {
  const g = getApp().globalData;
  return JSON.stringify([g.authEpoch || 0, g.environment || '', g.transport || 'http',
    g.baseUrl || '', g.cloudEnvironment || '', g.cloudService || '']);
}

function fileSize(path) {
  return new Promise((resolve, reject) => {
    const unreadable = () => reject(new Error('图片读取失败，请重新选择'));
    const fs = wx.getFileSystemManager?.();
    if (!fs?.stat) {
      unreadable();
      return;
    }
    fs.stat({ path, success(info) {
      const size = info?.stats?.size;
      if (!Number.isSafeInteger(size) || size < 0) unreadable();
      else if (!size) reject(new Error('选中的图片为空，请重新选择'));
      else resolve(size);
    }, fail: unreadable });
  });
}

function compress(path, width) {
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Error('图片压缩失败，请选择较小的 JPG 或 PNG 图片'));
    if (!wx.compressImage) {
      failed();
      return;
    }
    wx.compressImage({
      src: path, quality: width >= 640 ? 65 : 45, compressedWidth: width,
      success: image => image.tempFilePath ? resolve(image.tempFilePath) : failed(),
      fail: failed
    });
  });
}

async function uploadManagedImage(api, selection, fields, widths = [1024, 720, 480, 360]) {
  const assertContext = () => {
    if (selection.context !== imageContext()) {
      throw { code: 'UPLOAD_CONTEXT_CHANGED', message: '登录状态或服务环境已变化，请重新选择图片' };
    }
  };
  assertContext();
  const original = selection.file?.tempFilePath;
  if (!original) throw new Error('没有读取到所选图片，请重新选择');
  let path = original;
  if (getApp().globalData.transport === 'cloudrun') {
    let size = await fileSize(path);
    for (const width of widths) {
      if (size <= MAX_NATIVE_FILE_BYTES) break;
      path = await compress(original, width);
      size = await fileSize(path);
    }
    if (size > MAX_NATIVE_FILE_BYTES) {
      throw new Error('图片压缩失败，压缩后仍超过云托管上传上限，请选择较小的图片');
    }
  }
  assertContext();
  const url = await api.upload('/api/upload', path, fields, { quiet: true });
  assertContext();
  if (!url) throw new Error('上传服务未返回图片地址，请重试');
  return /^https?:\/\//i.test(url) ? url : (getApp().globalData.baseUrl || '') + url;
}

module.exports = { imageContext, uploadManagedImage };

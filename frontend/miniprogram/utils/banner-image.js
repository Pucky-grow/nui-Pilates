function bannerImageMode({ width, height }) {
  return width > height && height > 0 ? 'aspectFill' : 'aspectFit';
}

// 仅更换初始化数据里的占位图，保留原始地址供管理端保存。
function presetBanner(imageUrl) {
  switch (imageUrl) {
    case '/assets/banner/main.png': return '/assets/uni/hero.jpg';
    case '/assets/banner/newbie.png': return '/assets/uni/studio.jpg';
    case '/assets/banner/posture.png': return '/assets/uni/stretch.jpg';
    default: return '';
  }
}

module.exports = { bannerImageMode, presetBanner };

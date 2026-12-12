// 兼容演示数据中的旧占位图，门店上传的原图优先。
function courseImage(name, cover) {
  if (cover && cover !== '/assets/cover/course.png') return cover;
  if (/垫上/.test(name)) return '/assets/uni/mat.jpg';
  if (/核心床|器械/.test(name)) return '/assets/uni/teaser.jpg';
  if (/拉伸|放松|柔韧/.test(name)) return '/assets/uni/stretch.jpg';
  if (/核心|塑形/.test(name)) return '/assets/uni/ball.jpg';
  return '/assets/uni/leather.jpg';
}

function coachAvatar(url) {
  return !url || /^\/assets\/avatar\/coach[123]\.png$/.test(url) ? '' : url;
}

module.exports = { courseImage, coachAvatar };

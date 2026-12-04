function bannerImageMode({ width, height }) {
  return width > height && height > 0 ? 'aspectFill' : 'aspectFit';
}

module.exports = { bannerImageMode };

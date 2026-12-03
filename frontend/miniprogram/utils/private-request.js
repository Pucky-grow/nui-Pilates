const periods = [
  { value: 'MORNING', label: '上午' },
  { value: 'AFTERNOON', label: '下午' },
  { value: 'EVENING', label: '晚上' }
];

const stateLabels = {
  PENDING: '待门店处理',
  OFFERED: '待你确认',
  BOOKED: '已预约',
  DECLINED: '未能安排',
  WITHDRAWN: '已撤回'
};

function requestDisplay(row) {
  const offer = row.offer;
  return Object.assign({}, row, {
    stateLabel: row.state === 'OFFERED' && !row.canConfirm ? '确认已截止' : stateLabels[row.state],
    preferencesText: row.preferences.map(item => {
      const period = periods.find(value => value.value === item.period);
      return item.date.slice(5).replace('-', '/') + ' ' + (period?.label || '');
    }).join('、'),
    offerTime: offer ? offer.courseDate + ' ' + offer.startTime.slice(0, 5) + ' – ' + offer.endTime.slice(0, 5) : ''
  });
}

module.exports = { periods, requestDisplay };

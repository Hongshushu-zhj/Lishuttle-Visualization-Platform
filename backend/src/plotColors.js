const ranges = { RSRP: [-120, -40], SCR: [-30, 15], ECHORP: [-180, -110], DLRSSINR: [-10, 30] };

// MATLAB jet(256) 的三个通道依次相差 64 个颜色索引。
const jet = Array.from({ length: 256 }, (_, i) => [223, 159, 95].map(center =>
  Math.round(255 * Math.max(0, Math.min(1, 2 - Math.abs(i - center) / 64)))
));
const reversedJet = jet.slice().reverse();

function paletteFor(dataType) {
  return dataType === 'BESTSERVER' ? jet : reversedJet;
}

function defaultColorRange(dataType, indoor) {
  return indoor && dataType === 'RSRP' ? [-110, -40] : ranges[dataType] || null;
}

function validColorRange(range) {
  return Array.isArray(range) && range.length === 2 && range.every(Number.isFinite)
    && range[0] < range[1] && Number.isFinite(range[1] - range[0]);
}

module.exports = { paletteFor, defaultColorRange, validColorRange };

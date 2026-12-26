module.exports = {
  content: ['./src/dashboard.html'],
  safelist: [{ pattern: /^(bg|text|border)-(emerald|red|amber|blue|sky|cyan|purple|zinc|slate|white|black)-/ }, { pattern: /^(grid-cols|col-span)-/ }],
  theme: { extend: {} },
  plugins: []
};

const {buildSync} = require('esbuild');

buildSync({
  entryPoints: ['src/music/player-entry.js'],
  outfile: 'public/pig-music/player.min.js',
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020', 'safari15'],
  loader: {'.html':'text'},
});

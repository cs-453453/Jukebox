// Run with a current Node. Set JUKEBOX_NODE6 to run the skill itself on Node 6.

if (process.argv[2] === 'serve') {
  const Module = require('module');
  const load = Module._load;
  const views = {
    createView: (name, config) => ({
      config,
      on () {},
      removeAllListeners () {}
    }),
    changeView: (change, done, failure, ready) => {
      if (done) { done(); }
      if (ready) {
        ready(change.addView);
        process.send({ trackMenu: change.addView.config.viewConfig.id });
      }
    }
  };
  Module._load = function (name) {
    if (name === 'jibo') { return { face: { views } }; }
    if (name === '@be/be-framework') { return { BeSkill: class {} }; }
    return load.apply(this, arguments);
  };
  const element = tag => ({
    tag, style: {}, children: [], parentNode: null,
    addEventListener (event, action) { this[event] = action; },
    set textContent (text) { this.text = text; this.children = []; },
    appendChild (child) {
      child.parentNode = this;
      this.children.push(child);
      if (child.id === 'jukebox-albums') {
        albumMenu = child;
        const tiles = child.children[1].children;
        const image = tiles.length && tiles[0].children[0].children[1];
        process.send({
          albums: tiles.map(tile => tile.children[1].text),
          titleStyle: tiles.length && tiles[0].children[1].style.cssText,
          thumbnail: image && { src: image.src, width: image.width, height: image.height, style: image.style.cssText }
        });
      }
    },
    removeChild (child) {
      this.children = this.children.filter(item => item !== child);
      child.parentNode = null;
    },
    setAttribute () {},
    querySelector () { return null; }
  });
  let albumMenu;
  const face = element('face');
  global.document = { createElement: element, createElementNS: element, getElementById: () => face, body: face };
  global.Audio = function () { this.addEventListener = () => {}; };

  global.window = { require };
  const Skill = require('../index');
  const skill = new Skill();
  process.on('message', command => {
    if (command === 'open') { skill.open(); }
    if (command === 'selectAlbum') { albumMenu.children[1].children[0].click(); }
    if (command === 'close') { skill.close(() => process.send({ closed: true })); }
  });
  process.send({ node: process.version });
} else {
  require('./web-manager-client')(__filename);
}

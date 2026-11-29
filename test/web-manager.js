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
        const items = change.addView.config.viewConfig.list;
        process.send({ albums: items.map(item => item.action.data.albumId), icons: items.map(item => item.iconSrc) });
      }
    }
  };
  Module._load = function (name) {
    if (name === 'jibo') { return { face: { views } }; }
    if (name === '@be/be-framework') { return { BeSkill: class {} }; }
    return load.apply(this, arguments);
  };
  const element = () => ({
    style: {},
    addEventListener () {},
    appendChild () {},
    setAttribute () {},
    querySelector () { return null; }
  });
  global.document = { createElement: element, createElementNS: element, getElementById: element, body: element() };
  global.Audio = function () { this.addEventListener = () => {}; };

  global.Image = class {
    set src (value) { this.onerror(); }
  };
  global.Blob = function () {};
  global.URL = { createObjectURL: () => 'blob:test', revokeObjectURL () {} };
  global.window = { require };
  const Skill = require('../index');
  const skill = new Skill();
  process.on('message', command => {
    if (command === 'open') { skill.open(); }
    if (command === 'close') { skill.close(() => process.send({ closed: true })); }
  });
  process.send({ node: process.version });
} else {
  require('./web-manager-client')(__filename);
}

// Lemonit community plugin: Title Card
// License: CC0-1.0. Adds a centred title + subtitle card at the playhead.
function activate(api) {
  api.registerCommand({
    id: 'add',
    title: 'Add title card',
    category: 'Plugin: Title Card',
    keywords: ['title', 'card', 'intro', 'heading'],
    hint: 'Insert a centred title card at the playhead',
    run: function () {
      api.addTextClip({
        content: 'My Video Title',
        size: 0.11,
        weight: 800,
        color: '#ffe23d',
        stroke: '#000000',
        strokeWidth: 0.06,
        align: 'center',
        shadow: true,
        animation: 'fade',
        animDur: 0.5
      });
      api.toast('Title card added', 'success');
    }
  });
}

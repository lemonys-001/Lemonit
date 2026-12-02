// Lemonit community plugin: Lower Third
// License: CC0-1.0. Adds a styled lower-third text clip at the playhead.
function activate(api) {
  api.registerCommand({
    id: 'add',
    title: 'Add lower third',
    category: 'Plugin: Lower Third',
    keywords: ['lower third', 'name', 'title', 'caption'],
    hint: 'Insert a name/title lower third at the playhead',
    run: function () {
      var id = api.addTextClip({
        content: 'Your Name',
        size: 0.05,
        weight: 700,
        color: '#ffffff',
        stroke: '#000000',
        strokeWidth: 0.05,
        align: 'left',
        shadow: true,
        animation: 'fade',
        animDur: 0.3
      });
      // Position it in the lower-left third of the frame.
      api.editProject(function (p) {
        for (var i = 0; i < p.tracks.length; i++) {
          var clips = p.tracks[i].clips;
          for (var j = 0; j < clips.length; j++) {
            if (clips[j].id === id) {
              clips[j].keyframes.x = [{ t: 0, v: 0.06, ease: 'linear' }];
              clips[j].keyframes.y = [{ t: 0, v: 0.84, ease: 'linear' }];
            }
          }
        }
      }, 'Add lower third');
      api.toast('Lower third added — edit the text in the Text panel', 'success');
    }
  });
}

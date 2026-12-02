// Lemonit community plugin: Social Preset
// License: MIT. Switches the project to a vertical 1080x1920 social format
// and opens the export panel.
function activate(api) {
  api.registerCommand({
    id: 'vertical',
    title: 'Social preset: vertical 1080x1920',
    category: 'Plugin: Social Preset',
    keywords: ['social', 'vertical', 'reels', 'shorts', 'tiktok', '9:16'],
    hint: 'Set a 1080x1920 canvas and open export',
    run: function () {
      api.editProject(function (p) {
        p.settings.width = 1080;
        p.settings.height = 1920;
      }, 'Social preset');
      api.toast('Canvas set to 1080x1920 (9:16)', 'success');
      api.runCommand('project.export');
    }
  });
}

/** Photo-editor shell: stage + filmstrip + tools panel (responsive). */
import { useEffect, useState } from 'react';
import { usePhotoStore, type PhotoTool } from '../../state/photoStore';
import { PhotoStage } from './PhotoStage';
import { PhotoFilmstrip } from './PhotoFilmstrip';
import { PhotoPanel } from './PhotoPanel';
import { Sheet } from '../ui';
import { IconSliders, IconCrop, IconPalette, IconChip, IconWand, IconExport, IconTarget } from '../Icons';

const TOOLS: { id: PhotoTool; label: string; icon: React.ReactNode }[] = [
  { id: 'adjust', label: 'Adjust', icon: <IconSliders /> },
  { id: 'local', label: 'Local', icon: <IconTarget /> },
  { id: 'crop', label: 'Crop', icon: <IconCrop /> },
  { id: 'looks', label: 'Looks', icon: <IconPalette /> },
  { id: 'ai', label: 'AI', icon: <IconChip /> },
  { id: 'export', label: 'Export', icon: <IconExport /> },
];

export function PhotoApp() {
  const init = usePhotoStore((s) => s.init);
  const addPhotos = usePhotoStore((s) => s.addPhotos);
  const tool = usePhotoStore((s) => s.tool);
  const setTool = usePhotoStore((s) => s.setTool);
  const busy = usePhotoStore((s) => s.busy);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 860);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => { void init(); }, [init]);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 860);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // drag-drop images anywhere in the photo editor
  useEffect(() => {
    const onDrop = async (e: DragEvent) => {
      if (e.defaultPrevented) return;
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        await addPhotos(e.dataTransfer.files);
      }
    };
    const onDragOver = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragover', onDragOver);
    return () => { window.removeEventListener('drop', onDrop); window.removeEventListener('dragover', onDragOver); };
  }, [addPhotos]);

  const openTool = (t: PhotoTool) => { setTool(t); setSheetOpen(true); };

  return (
    <div className="photo-app">
      <div className="photo-main">
        <div className="photo-center">
          <PhotoStage />
          <PhotoFilmstrip />
        </div>
        {!isMobile && <PhotoPanel />}
      </div>

      {isMobile && (
        <nav className="toolbar photo-toolbar">
          {TOOLS.map((t) => (
            <button key={t.id} className={`tab-btn ${tool === t.id && sheetOpen ? 'active' : ''}`} onClick={() => openTool(t.id)}>
              {t.icon}<span>{t.label}</span>
            </button>
          ))}
        </nav>
      )}
      {isMobile && sheetOpen && (
        <Sheet title={TOOLS.find((t) => t.id === tool)?.label ?? 'Tools'} onClose={() => setSheetOpen(false)}>
          <PhotoPanel showTabs={false} />
        </Sheet>
      )}

      {busy && <div className="busy-bar"><div style={{ width: `${Math.round(busy.progress * 100)}%` }} /></div>}
    </div>
  );
}

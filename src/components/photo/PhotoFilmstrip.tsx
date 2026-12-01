/** Horizontal library of imported photos with import + remove. */
import { useRef } from 'react';
import { usePhotoStore } from '../../state/photoStore';
import { IconPlus, IconClose } from '../Icons';
import { IMAGE_ACCEPT } from '../../lib/formats';

export function PhotoFilmstrip() {
  const photos = usePhotoStore((s) => s.photos);
  const activeId = usePhotoStore((s) => s.activeId);
  const setActive = usePhotoStore((s) => s.setActive);
  const removePhoto = usePhotoStore((s) => s.removePhoto);
  const addPhotos = usePhotoStore((s) => s.addPhotos);
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <div className="photo-filmstrip">
      <button className="photo-add" onClick={() => fileRef.current?.click()} title="Import photos">
        <IconPlus style={{ width: 20, height: 20 }} />
        <span>Import</span>
      </button>
      <input ref={fileRef} type="file" accept={IMAGE_ACCEPT} multiple hidden
        onChange={async (e) => { if (e.target.files) await addPhotos(e.target.files); e.target.value = ''; }} />
      {photos.map((p) => (
        <div key={p.id} className={`photo-thumb ${p.id === activeId ? 'active' : ''}`} onClick={() => setActive(p.id)} title={p.name}>
          {p.thumb ? <img src={p.thumb} alt={p.name} draggable={false} /> : <div className="photo-thumb-ph" />}
          <button className="photo-thumb-remove" onClick={(e) => { e.stopPropagation(); removePhoto(p.id); }} title="Remove">
            <IconClose style={{ width: 12, height: 12 }} />
          </button>
        </div>
      ))}
      {photos.length === 0 && <span className="small faint" style={{ alignSelf: 'center', paddingLeft: 8 }}>No photos yet — import to begin</span>}
    </div>
  );
}

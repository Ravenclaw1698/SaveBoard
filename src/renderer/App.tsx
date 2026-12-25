import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clipboard, Pin, Search, Trash2, X } from 'lucide-react';
import type { Clip } from '../shared/types';
import { getThumbUrl } from './utils';

export const App: React.FC = () => {
  const [clips, setClips] = useState<Clip[]>([]);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<number, HTMLDivElement | null>>(new Map());

  const loadClips = useCallback(async (queryText: string) => {
    const fetched = await window.saveboard.getClips({
      search: queryText.trim() || undefined,
      limit: 200,
    });
    setClips(fetched);
    setActiveIndex(0);
  }, []);

  useEffect(() => {
    void loadClips(search);
  }, [search, loadClips]);

  useEffect(() => {
    const offClips = window.saveboard.onClipsChanged(() => {
      void loadClips(search);
    });

    const offShown = window.saveboard.onWindowShown(() => {
      setSearch('');
      setActiveIndex(0);
      void loadClips('');
      listRef.current?.scrollTo({ top: 0 });
      requestAnimationFrame(() => searchInputRef.current?.focus());
    });

    return () => {
      offClips();
      offShown();
    };
  }, [loadClips, search]);

  useEffect(() => {
    const active = clips[activeIndex];
    if (!active) return;
    itemRefs.current.get(active.id)?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, clips]);

  const handleCopyAndClose = useCallback(async (clip: Clip) => {
    await window.saveboard.copyClip(clip.id);
  }, []);

  const handleTogglePin = useCallback(async (e: React.MouseEvent, clip: Clip) => {
    e.stopPropagation();
    await window.saveboard.togglePin(clip.id);
  }, []);

  const handleDelete = useCallback(async (e: React.MouseEvent, clip: Clip) => {
    e.stopPropagation();
    await window.saveboard.deleteClip(clip.id);
  }, []);

  const handleClearAll = useCallback(async () => {
    await window.saveboard.clearHistory(true);
    await loadClips(search);
  }, [loadClips, search]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (search.trim()) {
          setSearch('');
        } else {
          void window.saveboard.hideWindow();
        }
        return;
      }

      if (e.key === 'ArrowDown' || (e.ctrlKey && e.key.toLowerCase() === 'j')) {
        e.preventDefault();
        if (clips.length > 0) {
          setActiveIndex((prev) => Math.min(clips.length - 1, prev + 1));
        }
        return;
      }

      if (e.key === 'ArrowUp' || (e.ctrlKey && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        if (clips.length > 0) {
          setActiveIndex((prev) => Math.max(0, prev - 1));
        }
        return;
      }

      if (e.key === 'Enter' && clips[activeIndex]) {
        e.preventDefault();
        void handleCopyAndClose(clips[activeIndex]);
        return;
      }

      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.length === 1 &&
        document.activeElement !== searchInputRef.current
      ) {
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, clips, handleCopyAndClose, search]);

  const hasUnpinned = clips.some((c) => !c.isPinned);

  return (
    <div className="w-full h-full p-1.5">
      <div className="win-clipboard-shell w-full h-full rounded-[14px] flex flex-col overflow-hidden text-zinc-100">
        {/* Minimal Windows-style Header */}
        <header className="app-drag shrink-0 flex items-center justify-between px-3.5 pt-3 pb-2">
          <div className="flex items-center gap-2">
            <Clipboard className="w-4 h-4 text-indigo-400" />
            <span className="text-[13px] font-semibold tracking-tight text-white">
              Clipboard
            </span>
          </div>

          <div className="app-no-drag flex items-center gap-1.5">
            {hasUnpinned && (
              <button
                type="button"
                onClick={() => void handleClearAll()}
                className="px-2 py-0.5 rounded-md text-[11px] font-medium text-zinc-300 bg-white/[0.07] hover:bg-white/[0.14] hover:text-white transition-colors cursor-pointer"
              >
                Clear all
              </button>
            )}
            <button
              type="button"
              onClick={() => void window.saveboard.hideWindow()}
              title="Close (Esc)"
              className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.1] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* Subtle compact search */}
        <div className="shrink-0 px-3 pb-2">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.05] border border-white/[0.08] focus-within:border-indigo-400/50 transition-colors">
            <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search..."
              className="flex-1 bg-transparent text-[12px] text-zinc-100 placeholder-zinc-500 focus:outline-none select-text"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  searchInputRef.current?.focus();
                }}
                className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Clip Cards */}
        <div
          ref={listRef}
          className="flex-1 overflow-y-auto custom-scroll px-3 pb-3 flex flex-col gap-1.5"
        >
          {clips.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-12">
              <Clipboard className="w-8 h-8 text-zinc-600 mb-2.5" />
              <p className="text-[13px] font-medium text-zinc-300">
                {search.trim() ? 'No matches' : 'Nothing here yet'}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">
                {search.trim()
                  ? 'Try another search term.'
                  : 'Copy any text or screenshot and it will appear here.'}
              </p>
            </div>
          ) : (
            clips.map((clip, idx) => {
              const isActive = idx === activeIndex;
              const thumbUrl = clip.type === 'image' ? getThumbUrl(clip) : null;

              return (
                <div
                  key={clip.id}
                  ref={(el) => {
                    if (el) itemRefs.current.set(clip.id, el);
                    else itemRefs.current.delete(clip.id);
                  }}
                  onClick={() => void handleCopyAndClose(clip)}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`group relative rounded-[10px] px-3 py-2.5 cursor-pointer transition-all duration-100 border ${
                    isActive
                      ? 'bg-white/[0.11] border-indigo-400/45 shadow-sm'
                      : 'bg-white/[0.045] border-white/[0.06] hover:bg-white/[0.09]'
                  }`}
                >
                  {/* Top-right Pin & Delete icons */}
                  <div
                    className={`absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded-md p-0.5 transition-all ${
                      clip.isPinned
                        ? 'opacity-100 group-hover:bg-[#1e2029]/95'
                        : 'opacity-0 group-hover:opacity-100 bg-[#1e2029]/95'
                    }`}
                  >
                    <button
                      type="button"
                      title={clip.isPinned ? 'Unpin' : 'Pin'}
                      onClick={(e) => void handleTogglePin(e, clip)}
                      className={`p-1 rounded transition-colors cursor-pointer ${
                        clip.isPinned
                          ? 'text-amber-400 hover:bg-amber-400/15'
                          : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/10'
                      }`}
                    >
                      <Pin
                        className={`w-3 h-3 ${clip.isPinned ? 'fill-amber-400/40' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      title="Delete"
                      onClick={(e) => void handleDelete(e, clip)}
                      className="p-1 rounded text-zinc-400 hover:text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Card Body */}
                  {clip.type === 'image' && thumbUrl ? (
                    <div className="pr-10">
                      <div className="rounded-lg overflow-hidden checkerboard-bg border border-white/10 max-h-28 flex items-center justify-center">
                        <img
                          src={thumbUrl}
                          alt={clip.preview}
                          className="max-h-28 w-auto object-contain"
                          loading="lazy"
                        />
                      </div>
                    </div>
                  ) : clip.type === 'color' && clip.metadata.color ? (
                    <div className="flex items-center gap-2.5 pr-10">
                      <span
                        className="w-5 h-5 rounded-md border border-white/20 shrink-0"
                        style={{ backgroundColor: clip.metadata.color.rgb }}
                      />
                      <span className="text-[13px] font-mono text-zinc-100 truncate">
                        {clip.content.trim()}
                      </span>
                    </div>
                  ) : (
                    <p
                      className={`text-[12.5px] leading-[1.45] text-zinc-100 whitespace-pre-wrap break-words line-clamp-3 pr-10 ${
                        clip.type === 'code' ? 'font-mono text-[11.5px]' : ''
                      }`}
                    >
                      {clip.content.trim()}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

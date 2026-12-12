import React, { useState } from 'react';
import { X } from 'lucide-react';
import { DiscoveredEntry } from '../types/world';

interface ArchiveDrawerProps {
  entries: DiscoveredEntry[];
  onClose: () => void;
}

export const ArchiveDrawer: React.FC<ArchiveDrawerProps> = ({
  entries,
  onClose,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(
    entries.length > 0 ? entries[0].instanceId : null
  );

  const selected = entries.find((e) => e.instanceId === selectedId) || entries[0] || null;

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#06070A]/82 px-6"
      role="dialog"
      aria-modal="true"
      aria-label="Recovered Historical Archive"
    >
      <div className="w-full max-w-3xl max-h-[82vh] flex flex-col border border-[#C89B54]/30 bg-[#10131A] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#F3ECE0]">
              Recovered Field Archive
            </h2>
            <p className="text-xs text-[#9A9284] font-mono-tabular mt-0.5">
              {entries.length} {entries.length === 1 ? 'record' : 'records'} cataloged in this sector
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close archive"
            className="p-1.5 text-[#A9A091] hover:text-[#F3ECE0] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {entries.length === 0 ? (
          <div className="p-10 text-center">
            <p className="font-display text-lg text-[#DFD5C5]">
              No Records Cataloged Yet
            </p>
            <p className="mt-2 text-sm text-[#9A9284] max-w-md mx-auto">
              Search the sidewalks, plazas, subway stations, and open hotel lobbies for warm amber glints to read dropped letters and records from 1934.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-5 flex-1 min-h-0">
            <div className="md:col-span-2 border-b md:border-b-0 md:border-r border-white/10 overflow-y-auto archive-scroll divide-y divide-white/5">
              {entries.map((entry) => {
                const active = selected?.instanceId === entry.instanceId;
                return (
                  <button
                    key={entry.instanceId}
                    type="button"
                    onClick={() => setSelectedId(entry.instanceId)}
                    className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1A1F2B] text-[#F3ECE0]'
                        : 'text-[#C7BFB0] hover:bg-[#141822]'
                    }`}
                  >
                    <div className="text-[11px] text-[#C89B54] font-mono-tabular">
                      {entry.template.date}
                    </div>
                    <div className="mt-0.5 text-sm font-medium truncate">
                      {entry.template.title}
                    </div>
                    <div className="mt-0.5 text-xs text-[#8E877B] truncate">
                      {entry.locationName}
                    </div>
                  </button>
                );
              })}
            </div>

            {selected && (
              <div className="md:col-span-3 p-6 overflow-y-auto archive-scroll">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#C89B54] font-mono-tabular">
                  <span>{selected.template.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selected.template.date}</span>
                </div>
                <h3 className="font-display mt-2 text-2xl font-bold text-[#F3ECE0]">
                  {selected.template.title}
                </h3>
                <div className="mt-1.5 text-xs text-[#9A9284]">
                  {selected.locationName} · {selected.intersection} · {selected.template.provenance}
                </div>
                <div className="mt-5 border-t border-white/10 pt-5">
                  <p className="text-sm italic text-[#DFD5C5]">
                    “{selected.template.excerpt}”
                  </p>
                  {selected.template.salutation && (
                    <p className="mt-4 font-display text-base italic text-[#EFE5D4]">
                      {selected.template.salutation}
                    </p>
                  )}
                  <p className="mt-3 text-[15px] leading-relaxed text-[#C7BFB0]">
                    {selected.template.body}
                  </p>
                  {selected.template.signature && (
                    <p className="mt-4 text-right font-display text-sm italic text-[#C89B54]">
                      {selected.template.signature}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

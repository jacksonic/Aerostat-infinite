import React from 'react';
import { X } from 'lucide-react';
import { DiscoveredEntry } from '../types/world';

interface ArtifactDossierModalProps {
  entry: DiscoveredEntry;
  onClose: () => void;
}

export const ArtifactDossierModal: React.FC<ArtifactDossierModalProps> = ({
  entry,
  onClose,
}) => {
  const { template, locationName, intersection } = entry;
  const isLetter = template.category === 'Street Letter';

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#06070A]/80 px-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dossier-title"
    >
      <div className="w-full max-w-lg border border-[#C89B54]/35 bg-[#10131A] p-7 md:p-8 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#C89B54] font-mono-tabular">
            <span>{template.category}</span>
            <span aria-hidden="true">·</span>
            <span>{template.date}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dossier"
            className="p-1 text-[#A9A091] hover:text-[#F3ECE0] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <h2
          id="dossier-title"
          className="font-display mt-3 text-2xl md:text-3xl font-bold text-[#F3ECE0] [text-wrap:balance]"
        >
          {template.title}
        </h2>

        <div className="mt-2 text-xs text-[#9A9284]">
          <span>{locationName}</span>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>{intersection}</span>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>{template.provenance}</span>
        </div>

        <div className="mt-5 border-t border-white/10 pt-5">
          <p className="text-sm font-medium italic text-[#DFD5C5]">
            “{template.excerpt}”
          </p>

          {isLetter ? (
            <div className="mt-4 border border-[#C89B54]/25 bg-[#161922] px-5 py-4">
              {template.salutation && (
                <p className="font-display text-base italic text-[#EFE5D4]">
                  {template.salutation}
                </p>
              )}
              <p className="mt-2.5 text-[15px] leading-relaxed text-[#D8CFC0]">
                {template.body}
              </p>
              {template.signature && (
                <p className="mt-4 text-right font-display text-sm italic text-[#C89B54]">
                  {template.signature}
                </p>
              )}
            </div>
          ) : (
            <p className="mt-4 text-[15px] leading-relaxed text-[#C7BFB0]">
              {template.body}
            </p>
          )}
        </div>

        <div className="mt-7 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="bg-[#C89B54] px-5 py-2.5 text-xs font-semibold text-[#0B0D12] hover:bg-[#D8AD67] transition-colors cursor-pointer"
          >
            {isLetter ? 'Fold Letter' : 'Return to Ruins'}
          </button>
        </div>
      </div>
    </div>
  );
};

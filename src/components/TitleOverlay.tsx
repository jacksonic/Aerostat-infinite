import React from 'react';
import { Compass, RefreshCw } from 'lucide-react';

interface TitleOverlayProps {
  seed: number;
  isTouchDevice: boolean;
  onChangeSeed: (newSeed: number) => void;
  onEnter: () => void;
}

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  seed,
  isTouchDevice,
  onChangeSeed,
  onEnter,
}) => {
  const randomizeSeed = () => {
    const next = Math.floor(10000 + Math.random() * 89999);
    onChangeSeed(next);
  };

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-gradient-to-t from-[#0B0D12]/95 via-[#0B0D12]/65 to-[#0B0D12]/40 px-4 sm:px-6 overflow-y-auto py-6">
      <div className="w-full max-w-xl border border-[#C89B54]/25 bg-[#0E1118]/92 p-6 sm:p-8 md:p-10 shadow-2xl">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#A9A091] font-mono-tabular">
          <span>New Amsterdam Archive</span>
          <span aria-hidden="true">·</span>
          <span>Autumn 1934</span>
          <span aria-hidden="true">·</span>
          <span>Sector Seed #{seed}</span>
        </div>

        <h1 className="font-display mt-3 sm:mt-4 text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-[#F3ECE0] [text-wrap:balance]">
          Aerostat: Metropolis 1934
        </h1>

        <p className="mt-3 sm:mt-4 text-sm sm:text-[15px] leading-relaxed text-[#C7BFB0] max-w-prose">
          Walk the silent avenues of a procedurally generated Manhattan left behind after the skyway blackouts. Step inside crumbling Art Deco hotel lobbies, listen to rigid Zeppelins rumbling through the overcast canyon above, and recover forgotten records of the final days.
        </p>

        <div className="mt-5 sm:mt-6 border-t border-white/10 pt-4 sm:pt-5 grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 text-xs text-[#A9A091]">
          <div>
            <div className="font-medium text-[#E6E0D4]">Move</div>
            <div className="mt-0.5 font-mono-tabular">
              {isTouchDevice ? 'Left Thumbstick' : 'W A S D / Arrows'}
            </div>
          </div>
          <div>
            <div className="font-medium text-[#E6E0D4]">Look</div>
            <div className="mt-0.5 font-mono-tabular">
              {isTouchDevice ? 'Drag Screen' : 'Mouse or Drag'}
            </div>
          </div>
          <div>
            <div className="font-medium text-[#E6E0D4]">Examine Relic</div>
            <div className="mt-0.5 font-mono-tabular">
              {isTouchDevice ? 'Tap Relic / Button' : 'E or Click'}
            </div>
          </div>
          <div>
            <div className="font-medium text-[#E6E0D4]">Flashlight</div>
            <div className="mt-0.5 font-mono-tabular">
              {isTouchDevice ? 'Controls Dock' : 'F Key'}
            </div>
          </div>
        </div>

        <div className="mt-6 sm:mt-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <label htmlFor="city-seed" className="text-xs text-[#A9A091]">
              City Seed
            </label>
            <input
              id="city-seed"
              type="number"
              value={seed}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10);
                if (!Number.isNaN(parsed)) onChangeSeed(Math.abs(parsed) % 999999);
              }}
              className="w-24 min-h-[44px] border border-white/15 bg-[#090B10] px-2.5 py-2 text-xs text-[#F3ECE0] font-mono-tabular focus:outline-none focus:border-[#C89B54]"
            />
            <button
              type="button"
              onClick={randomizeSeed}
              title="Generate New City Seed"
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center border border-white/15 bg-[#141822] p-2 text-[#C7BFB0] hover:text-[#F3ECE0] hover:border-[#C89B54]/50 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={onEnter}
            className="min-h-[48px] w-full sm:w-auto inline-flex items-center justify-center gap-2.5 bg-[#C89B54] px-6 py-3 text-sm font-semibold text-[#0B0D12] hover:bg-[#D8AD67] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Compass className="w-4 h-4" />
            <span>Enter the Ruins</span>
          </button>
        </div>
      </div>
    </div>
  );
};

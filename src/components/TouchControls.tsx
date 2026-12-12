import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { WorldArtifact } from '../types/world';

interface TouchControlsProps {
  dockCollapsed: boolean;
  hoveredArtifact: WorldArtifact | null;
  onMoveVector: (x: number, y: number) => void;
  onInspect: () => void;
}

const STICK_RADIUS = 44;

export const TouchControls: React.FC<TouchControlsProps> = ({
  dockCollapsed,
  hoveredArtifact,
  onMoveVector,
  onInspect,
}) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const activeTouchIdRef = useRef<number | null>(null);
  const mouseActiveRef = useRef<boolean>(false);

  const [knobOffset, setKnobOffset] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [engaged, setEngaged] = useState(false);

  const updateFromClientPos = useCallback(
    (clientX: number, clientY: number) => {
      const pad = padRef.current;
      if (!pad) return;
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);

      if (dist > STICK_RADIUS) {
        dx = (dx / dist) * STICK_RADIUS;
        dy = (dy / dist) * STICK_RADIUS;
      }

      setKnobOffset({ x: dx, y: dy });
      // Invert Y so dragging up moves forward (+1)
      onMoveVector(dx / STICK_RADIUS, -dy / STICK_RADIUS);
    },
    [onMoveVector]
  );

  const resetStick = useCallback(() => {
    activeTouchIdRef.current = null;
    mouseActiveRef.current = false;
    setEngaged(false);
    setKnobOffset({ x: 0, y: 0 });
    onMoveVector(0, 0);
  }, [onMoveVector]);

  useEffect(() => {
    const onWindowMouseMove = (e: MouseEvent) => {
      if (!mouseActiveRef.current) return;
      updateFromClientPos(e.clientX, e.clientY);
    };
    const onWindowMouseUp = () => {
      if (mouseActiveRef.current) resetStick();
    };
    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', onWindowMouseUp);
    };
  }, [updateFromClientPos, resetStick]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (activeTouchIdRef.current === null && e.changedTouches.length > 0) {
      const t = e.changedTouches[0];
      activeTouchIdRef.current = t.identifier;
      setEngaged(true);
      updateFromClientPos(t.clientX, t.clientY);
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (activeTouchIdRef.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === activeTouchIdRef.current) {
        updateFromClientPos(t.clientX, t.clientY);
        break;
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (activeTouchIdRef.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === activeTouchIdRef.current) {
        resetStick();
        break;
      }
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    mouseActiveRef.current = true;
    setEngaged(true);
    updateFromClientPos(e.clientX, e.clientY);
  };

  const bottomOffset = dockCollapsed ? 'bottom-12' : 'bottom-28 sm:bottom-24';

  return (
    <>
      {/* Left Thumb Virtual Movement Joystick */}
      <div
        ref={padRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onMouseDown={handleMouseDown}
        aria-label="Movement thumbstick"
        className={`fixed left-5 ${bottomOffset} z-20 w-28 h-28 rounded-full border border-[#C89B54]/40 bg-[#0B0D12]/65 flex items-center justify-center touch-none select-none transition-[bottom] duration-200`}
        style={{ touchAction: 'none' }}
      >
        {/* Subtle cardinal crosshairs inside thumbpad */}
        <div className="pointer-events-none absolute inset-3 rounded-full border border-white/10" />
        <div
          className={`pointer-events-none w-11 h-11 rounded-full border transition-colors ${
            engaged
              ? 'border-[#C89B54] bg-[#C89B54]/35'
              : 'border-[#C89B54]/60 bg-[#1B202C]/85'
          }`}
          style={{
            transform: `translate3d(${knobOffset.x}px, ${knobOffset.y}px, 0)`,
          }}
        />
      </div>

      {/* Right Thumb Contextual Examine Button (when artifact is in focus) */}
      {hoveredArtifact && (
        <div
          className={`fixed right-5 ${bottomOffset} z-20 transition-[bottom] duration-200`}
        >
          <button
            type="button"
            onTouchStart={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              onInspect();
            }}
            className="min-h-[52px] min-w-[120px] inline-flex items-center justify-center gap-2 bg-[#C89B54] px-5 py-3 text-sm font-semibold text-[#0B0D12] shadow-xl active:scale-[0.97] transition-transform cursor-pointer"
          >
            <Eye className="w-4 h-4" />
            <span>Examine</span>
          </button>
        </div>
      )}
    </>
  );
};

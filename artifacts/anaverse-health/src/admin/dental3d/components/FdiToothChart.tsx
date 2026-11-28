import React, { useEffect, useMemo, useState } from 'react';
import { Maximize2, X } from 'lucide-react';
import {
  CHILD_LOWER_LEFT_FDI,
  CHILD_LOWER_RIGHT_FDI,
  CHILD_UPPER_LEFT_FDI,
  CHILD_UPPER_RIGHT_FDI,
  getToothByFdi,
  LOWER_LEFT_FDI,
  LOWER_RIGHT_FDI,
  UPPER_LEFT_FDI,
  UPPER_RIGHT_FDI,
} from '../dentalData';
import type { CustomGlbRegistry } from '../glbPipeline';
import {
  generateToothThumbnailsForDentition,
  renderCustomToothThumbnail,
  type ToothThumbnailMap,
} from '../toothThumbnailRenderer';
import type { DentitionMode, FdiToothId } from '../types';

interface FdiToothChartProps {
  dentition: DentitionMode;
  selectedFdi: FdiToothId;
  hoveredFdi: FdiToothId | null;
  customGlbRegistry?: CustomGlbRegistry;
  /** Tish kartasida yozuvi (tashxisi) bor tishlar */
  recordedFdi?: ReadonlySet<number>;
  /** Yozuvdagi tashxis matni — tooltip uchun */
  recordedInfo?: Partial<Record<number, string>>;
  /** Ko'p tanlovga kiritilgan tishlar */
  batchSelectedFdi?: ReadonlySet<number>;
  onChangeDentition: (mode: DentitionMode) => void;
  onSelectTooth: (fdi: FdiToothId) => void;
  onHoverTooth: (fdi: FdiToothId | null) => void;
}

export const FdiToothChart: React.FC<FdiToothChartProps> = ({
  dentition,
  selectedFdi,
  hoveredFdi,
  customGlbRegistry,
  recordedFdi,
  recordedInfo,
  batchSelectedFdi,
  onChangeDentition,
  onSelectTooth,
  onHoverTooth,
}) => {
  const [baseThumbnails, setBaseThumbnails] = useState<ToothThumbnailMap>({});
  const [customThumbnails, setCustomThumbnails] = useState<ToothThumbnailMap>({});
  const [isExpanded, setIsExpanded] = useState(false);

  const isChild = dentition === 'child';

  // Render photorealistic 3D tooth snapshots for the active dentition (32 adult or 20 child teeth)
  useEffect(() => {
    let active = true;
    generateToothThumbnailsForDentition(dentition).then((map) => {
      if (active) {
        setBaseThumbnails((prev) => ({ ...prev, ...map }));
      }
    });
    return () => {
      active = false;
    };
  }, [dentition]);

  // Keep 3D tooth card thumbnails synchronized whenever a custom .glb is imported or reset
  useEffect(() => {
    if (!customGlbRegistry) {
      setCustomThumbnails({});
      return;
    }

    const entries = Object.entries(customGlbRegistry);
    if (entries.length === 0) {
      setCustomThumbnails({});
      return;
    }

    const nextCustom: ToothThumbnailMap = {};
    for (const [fdiStr, model] of entries) {
      if (!model) continue;
      const fdi = Number(fdiStr) as FdiToothId;
      const tooth = getToothByFdi(fdi);
      if (!tooth) continue;
      const url = renderCustomToothThumbnail(tooth, model);
      if (url) {
        nextCustom[fdi] = url;
      }
    }
    setCustomThumbnails(nextCustom);
  }, [customGlbRegistry]);

  // Close expanded realistic 3D card modal on Escape
  useEffect(() => {
    if (!isExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isExpanded]);

  const activeTooth = useMemo(
    () => getToothByFdi(hoveredFdi ?? selectedFdi),
    [hoveredFdi, selectedFdi],
  );

  const upperRight = isChild ? CHILD_UPPER_RIGHT_FDI : UPPER_RIGHT_FDI;
  const upperLeft = isChild ? CHILD_UPPER_LEFT_FDI : UPPER_LEFT_FDI;
  const lowerRight = isChild ? CHILD_LOWER_RIGHT_FDI : LOWER_RIGHT_FDI;
  const lowerLeft = isChild ? CHILD_LOWER_LEFT_FDI : LOWER_LEFT_FDI;

  const activeDentitionIds = useMemo(
    () => [...upperRight, ...upperLeft, ...lowerRight, ...lowerLeft],
    [upperRight, upperLeft, lowerRight, lowerLeft],
  );

  const thumbsLoadedCount = useMemo(
    () => activeDentitionIds.filter((id) => Boolean(baseThumbnails[id])).length,
    [activeDentitionIds, baseThumbnails],
  );

  const renderDentitionSwitcher = (testIdPrefix: string) => (
    <div
      role="group"
      aria-label="Tish to‘plami turi"
      className="flex items-center gap-0.5 rounded-lg border border-white/[0.1] bg-[#0d1118] p-0.5"
    >
      <button
        type="button"
        data-testid={`${testIdPrefix}-adult-btn`}
        onClick={() => onChangeDentition('adult')}
        aria-pressed={!isChild}
        className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
          !isChild
            ? 'bg-blue-600 text-white shadow-sm'
            : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-100'
        }`}
      >
        Kattalar (32)
      </button>
      <button
        type="button"
        data-testid={`${testIdPrefix}-child-btn`}
        onClick={() => onChangeDentition('child')}
        aria-pressed={isChild}
        className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
          isChild
            ? 'bg-blue-600 text-white shadow-sm'
            : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-100'
        }`}
      >
        Bolalar (20)
      </button>
    </div>
  );

  const renderToothCard = (fdi: FdiToothId, enlarged: boolean) => {
    const tooth = getToothByFdi(fdi);
    const isSelected = selectedFdi === fdi;
    const isHovered = hoveredFdi === fdi;
    const hasCustomGlb = Boolean(customGlbRegistry?.[fdi]);
    const thumbUrl = customThumbnails[fdi] ?? baseThumbnails[fdi];
    const isRecorded = recordedFdi?.has(fdi) ?? false;
    const isBatchSelected = !isSelected && (batchSelectedFdi?.has(fdi) ?? false);
    const recordLabel = recordedInfo?.[fdi];

    return (
      <button
        key={fdi}
        type="button"
        data-testid={enlarged ? `fdi-modal-card-${fdi}` : `fdi-card-${fdi}`}
        onClick={() => onSelectTooth(fdi)}
        onMouseEnter={() => onHoverTooth(fdi)}
        onMouseLeave={() => onHoverTooth(null)}
        aria-label={`Tish ${fdi} — ${tooth.uzFullName}${recordLabel ? `, tashxis: ${recordLabel}` : ''}`}
        aria-pressed={isSelected}
        title={`${fdi} — ${tooth.uzFullName}${recordLabel ? `\nTashxis: ${recordLabel}` : ''}`}
        className={`group relative flex flex-col items-center justify-between rounded-lg border transition-all duration-150 ${
          enlarged ? 'px-1.5 py-2' : 'px-0.5 py-1'
        } ${
          isSelected
            ? 'border-blue-500/80 bg-blue-600/20 shadow-[0_0_16px_rgba(37,99,235,0.28)]'
            : isBatchSelected
              ? 'border-blue-400/50 bg-blue-600/10'
              : isHovered
                ? 'border-blue-400/40 bg-white/[0.07]'
                : 'border-white/[0.06] bg-[#0e1420]/85 hover:border-white/[0.16] hover:bg-white/[0.06]'
        }`}
      >
        {hasCustomGlb && (
          <span
            title="Maxsus GLB modeli"
            className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-emerald-400"
          />
        )}

        {isRecorded && (
          <span
            title={recordLabel ? `Tashxis: ${recordLabel}` : "Tashxis qo'yilgan"}
            className="absolute left-1 top-1 h-1.5 w-1.5 rounded-full bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.85)]"
          />
        )}

        <div
          className={`flex items-center justify-center ${
            enlarged
              ? isChild
                ? 'h-26 w-16 sm:h-30 sm:w-20'
                : 'h-24 w-14 sm:h-28 sm:w-16'
              : isChild
                ? 'h-12 w-10 sm:h-13 sm:w-11'
                : 'h-12 w-8 sm:h-13 sm:w-9'
          }`}
        >
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt=""
              aria-hidden="true"
              draggable={false}
              className={`h-full w-full select-none object-contain transition-transform duration-150 ${
                isSelected
                  ? 'scale-105 drop-shadow-[0_4px_10px_rgba(59,130,246,0.45)]'
                  : 'drop-shadow-[0_3px_6px_rgba(0,0,0,0.7)] group-hover:scale-110'
              }`}
            />
          ) : (
            <div
              aria-hidden="true"
              className="h-3/4 w-2/3 animate-pulse rounded-md bg-white/[0.08]"
            />
          )}
        </div>

        <span
          className={`mt-0.5 font-mono tabular-nums leading-none ${
            enlarged ? 'text-xs' : 'text-[11px]'
          } ${
            isSelected
              ? 'font-semibold text-blue-300'
              : isHovered
                ? 'font-medium text-slate-100'
                : 'font-medium text-slate-400 group-hover:text-slate-200'
          }`}
        >
          {fdi}
        </span>
      </button>
    );
  };

  const renderQuadrantGrid = (enlarged: boolean) => {
    const quadrantCols = isChild ? 'grid-cols-5' : 'grid-cols-8';
    const minGridW = enlarged
      ? isChild
        ? 'min-w-[680px] max-w-4xl mx-auto'
        : 'min-w-[820px]'
      : isChild
        ? 'min-w-[460px] max-w-[740px] mx-auto'
        : 'min-w-[630px]';

    return (
      <div className="overflow-x-auto pb-0.5">
        <div className={minGridW}>
          {/* Upper Arch Row: Adult Q1|Q2 (18..11 | 21..28) or Child Q5|Q6 (55..51 | 61..65) */}
          <div
            className={`grid grid-cols-[1fr_1px_1fr] items-end ${
              enlarged ? 'gap-3 pb-3' : 'gap-2 pb-1.5'
            }`}
          >
            <div className={`grid ${quadrantCols} ${enlarged ? 'gap-2' : 'gap-1'}`}>
              {upperRight.map((fdi) => renderToothCard(fdi, enlarged))}
            </div>
            <div className="h-full bg-white/15" aria-hidden="true" />
            <div className={`grid ${quadrantCols} ${enlarged ? 'gap-2' : 'gap-1'}`}>
              {upperLeft.map((fdi) => renderToothCard(fdi, enlarged))}
            </div>
          </div>

          {/* Occlusal Horizontal Divider */}
          <div className="h-px w-full bg-white/15" aria-hidden="true" />

          {/* Lower Arch Row: Adult Q4|Q3 (48..41 | 31..38) or Child Q8|Q7 (85..81 | 71..75) */}
          <div
            className={`grid grid-cols-[1fr_1px_1fr] items-start ${
              enlarged ? 'gap-3 pt-3' : 'gap-2 pt-1.5'
            }`}
          >
            <div className={`grid ${quadrantCols} ${enlarged ? 'gap-2' : 'gap-1'}`}>
              {lowerRight.map((fdi) => renderToothCard(fdi, enlarged))}
            </div>
            <div className="h-full bg-white/15" aria-hidden="true" />
            <div className={`grid ${quadrantCols} ${enlarged ? 'gap-2' : 'gap-1'}`}>
              {lowerLeft.map((fdi) => renderToothCard(fdi, enlarged))}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <section
        aria-label="FDI 3D tishlar sxemasi"
        className="border-t border-white/[0.08] bg-[#131924] px-3 py-2 sm:px-4"
        data-testid="fdi-tooth-chart"
        data-dentition={dentition}
        data-tooth-count={activeDentitionIds.length}
        data-thumbnails-loaded={thumbsLoadedCount}
      >
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 whitespace-nowrap font-semibold text-slate-200">
              {isChild ? 'Bolalar tish kartasi (20 sut tishi)' : 'Tish tanlash (3D FDI karta)'}
            </span>
            <span aria-hidden="true" className="hidden md:inline text-slate-600">
              ·
            </span>
            <span className="hidden truncate text-slate-300 md:inline">
              <span className="font-mono font-semibold text-blue-400 tabular-nums">
                {activeTooth.fdi}
              </span>{' '}
              — {activeTooth.uzFullName}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {renderDentitionSwitcher('dentition')}
            <button
              type="button"
              data-testid="expand-fdi-card-btn"
              onClick={() => setIsExpanded(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.1] bg-[#0e1420] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-blue-500/50 hover:bg-blue-600/15 hover:text-white"
            >
              <Maximize2 className="h-3 w-3" />
              <span className="hidden sm:inline">Katta 3D karta</span>
            </button>
          </div>
        </div>

        {renderQuadrantGrid(false)}
      </section>

      {/* Expanded Full-Size Realistic 3D Clinical Tooth Card Dialog */}
      {isExpanded && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Realistik 3D tish kartasi"
          data-testid="fdi-expanded-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 sm:p-6"
          onClick={() => setIsExpanded(false)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#131924] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header (mirrors reference layout with Kattalar | Bolalar toggle on right) */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] px-5 py-4">
              <div>
                <h2 className="text-base font-bold tracking-tight text-slate-50">
                  {isChild
                    ? 'Tish tanlash — Bolalar 3D Sut Tishlari Kartasi (20 tish)'
                    : 'Tish tanlash — Kattalar 3D Tish Kartasi (32 tish)'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  {isChild
                    ? 'Yosh bolalar uchun 20 ta sut tishi (FDI 51–85): har kvadrantda 5 tadan tish realistik 3D shaklda.'
                    : 'Kattalar uchun 32 ta doimiy tish (FDI 11–48): har bir tish haqiqiy 3D anatomik shaklda ko‘rsatilgan.'}
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                {renderDentitionSwitcher('modal-dentition')}
                <button
                  type="button"
                  aria-label="Katta 3D kartani yopish"
                  onClick={() => setIsExpanded(false)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-[#0e1420] text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Quadrant labels + Realistic 3D Tooth Grid */}
            <div className="overflow-y-auto px-5 py-4">
              <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-slate-400">
                <span>
                  {isChild
                    ? 'Yuqori o‘ng (55–51) · Pastki o‘ng (85–81)'
                    : 'Yuqori o‘ng (18–11) · Pastki o‘ng (48–41)'}
                </span>
                <span>
                  {isChild
                    ? 'Yuqori chap (61–65) · Pastki chap (71–75)'
                    : 'Yuqori chap (21–28) · Pastki chap (31–38)'}
                </span>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#0c111a]/80 p-3.5">
                {renderQuadrantGrid(true)}
              </div>
            </div>

            {/* Active Tooth Clinical Readout Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] bg-[#101520] px-5 py-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="rounded-md bg-blue-600/20 px-2 py-1 font-mono font-semibold text-blue-300 ring-1 ring-blue-500/40 tabular-nums">
                  FDI {activeTooth.fdi}
                </span>
                <div>
                  <div className="font-semibold text-slate-100">{activeTooth.uzFullName}</div>
                  <div className="text-[11px] text-slate-400">
                    {activeTooth.latinName} · {activeTooth.rootCount} ildiz ·{' '}
                    {activeTooth.cuspCount > 0
                      ? `${activeTooth.cuspCount} do‘mboq`
                      : 'Kesuvchi qirra'}{' '}
                    · Chiqish davri: {activeTooth.eruptionAge} · Balandlik:{' '}
                    {(
                      activeTooth.dimensions.crownHeight + activeTooth.dimensions.rootLength
                    ).toFixed(1)}{' '}
                    mm
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-500"
              >
                3D modelda ko‘rish
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

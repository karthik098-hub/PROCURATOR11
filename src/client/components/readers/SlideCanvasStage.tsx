import React from 'react';
import katex from 'katex';
import type {
  SlideBackgroundSpec,
  SlideCanvasNode,
  SlideChartData,
  SlideDetailPayload,
  SlideFillSpec,
  SlideParagraph,
  SlideStrokeSpec,
  SlideTextRun,
} from '../../../shared/filePreview';
import { buildReaderAssetUrl } from '../../services/authenticatedFiles';
import { AuthenticatedImg } from '../AuthenticatedMedia';

export interface SlideCanvasStageProps {
  fileId: string;
  slide: SlideDetailPayload;
  scale: number;
  searchQuery?: string;
  interactive?: boolean;
  idPrefix?: string;
  showShadow?: boolean;
}

function buildFillPaint(fill: SlideFillSpec | undefined, gradId: string): string {
  if (!fill || fill.type === 'none') return 'none';
  if (fill.type === 'gradient' && fill.gradient && fill.gradient.stops.length >= 2) {
    return `url(#${gradId})`;
  }
  return fill.color || 'none';
}

function buildStrokeDashArray(dash: SlideStrokeSpec['dash'] | undefined, widthPt: number): string | undefined {
  const w = Math.max(0.75, widthPt);
  if (dash === 'dash') return `${w * 3.5} ${w * 2}`;
  if (dash === 'dot') return `${w} ${w * 1.6}`;
  if (dash === 'dashDot') return `${w * 3.5} ${w * 1.5} ${w} ${w * 1.5}`;
  return undefined;
}

function buildPresetShapeSvgPath(preset: string | undefined, w: number, h: number): string | null {
  const name = (preset || 'rect').toLowerCase();
  switch (name) {
    case 'triangle':
      return `M ${w / 2} 0 L ${w} ${h} L 0 ${h} Z`;
    case 'rttriangle':
      return `M 0 0 L ${w} ${h} L 0 ${h} Z`;
    case 'diamond':
      return `M ${w / 2} 0 L ${w} ${h / 2} L ${w / 2} ${h} L 0 ${h / 2} Z`;
    case 'parallelogram': {
      const dx = Math.min(w * 0.22, h * 0.35);
      return `M ${dx} 0 L ${w} 0 L ${w - dx} ${h} L 0 ${h} Z`;
    }
    case 'trapezoid': {
      const dx = Math.min(w * 0.18, w * 0.3);
      return `M ${dx} 0 L ${w - dx} 0 L ${w} ${h} L 0 ${h} Z`;
    }
    case 'hexagon': {
      const dx = w * 0.22;
      return `M ${dx} 0 L ${w - dx} 0 L ${w} ${h / 2} L ${w - dx} ${h} L ${dx} ${h} L 0 ${h / 2} Z`;
    }
    case 'pentagon':
      return `M ${w * 0.5} 0 L ${w} ${h * 0.38} L ${w * 0.81} ${h} L ${w * 0.19} ${h} L 0 ${h * 0.38} Z`;
    case 'rightarrow': {
      const headW = Math.min(w * 0.38, h * 0.75);
      const bodyTop = h * 0.24;
      const bodyBot = h * 0.76;
      return `M 0 ${bodyTop} L ${w - headW} ${bodyTop} L ${w - headW} 0 L ${w} ${h / 2} L ${w - headW} ${h} L ${w - headW} ${bodyBot} L 0 ${bodyBot} Z`;
    }
    case 'leftarrow': {
      const headW = Math.min(w * 0.38, h * 0.75);
      const bodyTop = h * 0.24;
      const bodyBot = h * 0.76;
      return `M ${w} ${bodyTop} L ${headW} ${bodyTop} L ${headW} 0 L 0 ${h / 2} L ${headW} ${h} L ${headW} ${bodyBot} L ${w} ${bodyBot} Z`;
    }
    case 'uparrow': {
      const headH = Math.min(h * 0.38, w * 0.75);
      const bodyL = w * 0.24;
      const bodyR = w * 0.76;
      return `M ${w / 2} 0 L ${w} ${headH} L ${bodyR} ${headH} L ${bodyR} ${h} L ${bodyL} ${h} L ${bodyL} ${headH} L 0 ${headH} Z`;
    }
    case 'downarrow': {
      const headH = Math.min(h * 0.38, w * 0.75);
      const bodyL = w * 0.24;
      const bodyR = w * 0.76;
      return `M ${bodyL} 0 L ${bodyR} 0 L ${bodyR} ${h - headH} L ${w} ${h - headH} L ${w / 2} ${h} L 0 ${h - headH} L ${bodyL} ${h - headH} Z`;
    }
    case 'leftrightarrow': {
      const headW = Math.min(w * 0.26, h * 0.6);
      const bodyTop = h * 0.26;
      const bodyBot = h * 0.74;
      return `M 0 ${h / 2} L ${headW} 0 L ${headW} ${bodyTop} L ${w - headW} ${bodyTop} L ${w - headW} 0 L ${w} ${h / 2} L ${w - headW} ${h} L ${w - headW} ${bodyBot} L ${headW} ${bodyBot} L ${headW} ${h} Z`;
    }
    case 'plus': {
      const x1 = w * 0.32;
      const x2 = w * 0.68;
      const y1 = h * 0.32;
      const y2 = h * 0.68;
      return `M ${x1} 0 L ${x2} 0 L ${x2} ${y1} L ${w} ${y1} L ${w} ${y2} L ${x2} ${y2} L ${x2} ${h} L ${x1} ${h} L ${x1} ${y2} L 0 ${y2} L 0 ${y1} L ${x1} ${y1} Z`;
    }
    case 'star5': {
      const cx = w / 2;
      const cy = h / 2;
      const rx = w / 2;
      const ry = h / 2;
      const pts: string[] = [];
      for (let i = 0; i < 10; i += 1) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 5;
        const factor = i % 2 === 0 ? 1 : 0.4;
        const px = cx + Math.cos(angle) * rx * factor;
        const py = cy + Math.sin(angle) * ry * factor;
        pts.push(`${i === 0 ? 'M' : 'L'} ${px.toFixed(2)} ${py.toFixed(2)}`);
      }
      return `${pts.join(' ')} Z`;
    }
    default:
      return null;
  }
}

function renderHighlightedString(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q || !text) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(re);
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        style={{
          backgroundColor: 'rgba(250, 204, 21, 0.72)',
          color: '#111827',
          borderRadius: '2px',
          padding: '0 1px',
        }}
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

function renderRunContent(run: SlideTextRun, idx: number, searchQuery: string): React.ReactNode {
  if (run.isLineBreak) {
    return <br key={idx} />;
  }

  if (run.mathHtml || run.mathLatex) {
    let html = run.mathHtml || '';
    if (!html && run.mathLatex) {
      try {
        html = katex.renderToString(run.mathLatex, {
          displayMode: Boolean(run.mathDisplay),
          throwOnError: false,
          strict: false,
          trust: false,
          output: 'html',
        });
      } catch {
        html = '';
      }
    }
    const mathStyle: React.CSSProperties = {
      fontSize: run.fontSizePt ? `${run.fontSizePt}px` : undefined,
      color: run.color || '#111827',
      display: run.mathDisplay ? 'block' : 'inline-block',
      textAlign: run.mathDisplay ? 'center' : undefined,
      margin: run.mathDisplay ? '2px 0' : '0 1px',
      verticalAlign: 'middle',
    };
    if (html) {
      return (
        <span
          key={idx}
          className="pr-slide-katex"
          style={mathStyle}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }
    return (
      <span key={idx} style={mathStyle}>
        {run.mathLatex}
      </span>
    );
  }

  const decorations: string[] = [];
  if (run.underline) decorations.push('underline');
  if (run.strike) decorations.push('line-through');

  const style: React.CSSProperties = {
    fontWeight: run.bold ? 700 : undefined,
    fontStyle: run.italic ? 'italic' : undefined,
    textDecoration: decorations.length > 0 ? decorations.join(' ') : undefined,
    fontFamily: run.fontFamily || undefined,
    fontSize: run.fontSizePt
      ? run.superscript || run.subscript
        ? `${Math.max(6, run.fontSizePt * 0.68)}px`
        : `${run.fontSizePt}px`
      : undefined,
    color: run.color || undefined,
    verticalAlign: run.superscript ? 'super' : run.subscript ? 'sub' : undefined,
    whiteSpace: 'pre-wrap',
  };

  return (
    <span key={idx} style={style}>
      {renderHighlightedString(run.text || '', searchQuery)}
    </span>
  );
}

const ParagraphList: React.FC<{
  paragraphs: SlideParagraph[];
  searchQuery: string;
  defaultFontSizePt?: number;
}> = ({ paragraphs, searchQuery, defaultFontSizePt = 14 }) => {
  return (
    <>
      {paragraphs.map((p, pIdx) => {
        const hasRuns = p.runs.length > 0;
        const align = p.align || 'left';
        const levelIndent = Math.max(0, p.level || 0) * 14;
        const marginLeft = Math.max(0, (p.indentPt || 0) + levelIndent);

        return (
          <div
            key={pIdx}
            style={{
              textAlign: align,
              paddingLeft: marginLeft > 0 ? `${marginLeft}px` : undefined,
              marginTop: p.spaceBeforePt ? `${p.spaceBeforePt}px` : undefined,
              marginBottom: p.spaceAfterPt ? `${p.spaceAfterPt}px` : '2px',
              lineHeight: p.lineHeight ? String(p.lineHeight) : '1.22',
              fontSize: `${defaultFontSizePt}px`,
              minHeight: !hasRuns ? '0.9em' : undefined,
              display: p.bullet ? 'flex' : 'block',
              alignItems: p.bullet ? 'baseline' : undefined,
              justifyContent:
                p.bullet && align === 'center'
                  ? 'center'
                  : p.bullet && align === 'right'
                  ? 'flex-end'
                  : undefined,
              gap: p.bullet ? '5px' : undefined,
              wordBreak: 'break-word',
              overflowWrap: 'anywhere',
            }}
          >
            {p.bullet && (
              <span
                aria-hidden="true"
                style={{
                  color: p.bulletColor || p.runs[0]?.color || 'currentColor',
                  fontSize: p.runs[0]?.fontSizePt ? `${p.runs[0].fontSizePt}px` : undefined,
                  flexShrink: 0,
                }}
              >
                {p.bullet}
              </span>
            )}
            <span style={{ minWidth: 0, flex: p.bullet ? '1 1 auto' : undefined }}>
              {hasRuns
                ? p.runs.map((r, rIdx) => renderRunContent(r, rIdx, searchQuery))
                : '\u00A0'}
            </span>
          </div>
        );
      })}
    </>
  );
};

function renderArrowMarker(
  markerId: string,
  kind: SlideStrokeSpec['headEnd'],
  color: string,
  isHead: boolean
): React.ReactNode {
  if (!kind || kind === 'none') return null;
  if (kind === 'oval') {
    return (
      <marker
        id={markerId}
        viewBox="0 0 10 10"
        refX={5}
        refY={5}
        markerWidth={6}
        markerHeight={6}
        orient="auto-start-reverse"
      >
        <circle cx={5} cy={5} r={4} fill={color} />
      </marker>
    );
  }
  if (kind === 'diamond') {
    return (
      <marker
        id={markerId}
        viewBox="0 0 10 10"
        refX={isHead ? 2 : 8}
        refY={5}
        markerWidth={7}
        markerHeight={7}
        orient="auto"
      >
        <path d="M 0 5 L 5 1 L 10 5 L 5 9 Z" fill={color} />
      </marker>
    );
  }
  if (kind === 'arrow') {
    return (
      <marker
        id={markerId}
        viewBox="0 0 10 10"
        refX={isHead ? 1 : 9}
        refY={5}
        markerWidth={7}
        markerHeight={7}
        orient="auto"
      >
        {isHead ? (
          <path d="M 8 1 L 1 5 L 8 9" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d="M 2 1 L 9 5 L 2 9" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
        )}
      </marker>
    );
  }
  if (kind === 'stealth') {
    return (
      <marker
        id={markerId}
        viewBox="0 0 10 10"
        refX={isHead ? 1.5 : 8.5}
        refY={5}
        markerWidth={7}
        markerHeight={7}
        orient="auto"
      >
        {isHead ? (
          <path d="M 10 1 L 0 5 L 10 9 L 7.5 5 Z" fill={color} />
        ) : (
          <path d="M 0 1 L 10 5 L 0 9 L 2.5 5 Z" fill={color} />
        )}
      </marker>
    );
  }
  // triangle default
  return (
    <marker
      id={markerId}
      viewBox="0 0 10 10"
      refX={isHead ? 1.5 : 8.5}
      refY={5}
      markerWidth={7}
      markerHeight={7}
      orient="auto"
    >
      {isHead ? <path d="M 10 1 L 0 5 L 10 9 Z" fill={color} /> : <path d="M 0 1 L 10 5 L 0 9 Z" fill={color} />}
    </marker>
  );
}

const ChartSvgRenderer: React.FC<{ chart: SlideChartData; w: number; h: number }> = ({ chart, w, h }) => {
  const safeW = Math.max(80, w);
  const safeH = Math.max(60, h);
  const hasLegend = chart.series.length > 0;
  const padTop = chart.title ? 28 : 14;
  const padBottom = hasLegend ? 38 : 24;
  const padLeft = 38;
  const padRight = 14;
  const plotW = Math.max(20, safeW - padLeft - padRight);
  const plotH = Math.max(20, safeH - padTop - padBottom);

  const allVals = chart.series.flatMap((s) => s.values);
  const rawMax = Math.max(1, ...allVals, 0);
  const rawMin = Math.min(0, ...allVals);
  const span = Math.max(1, rawMax - rawMin);

  const toPlotY = (val: number) => padTop + plotH - ((val - rawMin) / span) * plotH;

  if (chart.chartType === 'pie') {
    const first = chart.series[0];
    const vals = first?.values || [];
    const total = vals.reduce((acc, v) => acc + Math.max(0, v), 0) || 1;
    const cx = safeW / 2;
    const cy = padTop + plotH / 2;
    const r = Math.max(12, Math.min(plotW, plotH) * 0.42);
    const palette = ['#2563EB', '#16A34A', '#EA580C', '#9333EA', '#0891B2', '#DC2626', '#CA8A04'];
    let angle = -Math.PI / 2;

    return (
      <svg width={safeW} height={safeH} viewBox={`0 0 ${safeW} ${safeH}`} className="block">
        <rect x={0} y={0} width={safeW} height={safeH} fill="rgba(255,255,255,0.92)" rx={4} />
        {chart.title && (
          <text x={safeW / 2} y={16} textAnchor="middle" fontSize={11} fontWeight={700} fill="#111827">
            {chart.title}
          </text>
        )}
        {vals.map((val, i) => {
          const frac = Math.max(0, val) / total;
          const nextAngle = angle + frac * Math.PI * 2;
          const x1 = cx + r * Math.cos(angle);
          const y1 = cy + r * Math.sin(angle);
          const x2 = cx + r * Math.cos(nextAngle);
          const y2 = cy + r * Math.sin(nextAngle);
          const largeArc = frac > 0.5 ? 1 : 0;
          const path =
            frac >= 0.999
              ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
              : `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
          angle = nextAngle;
          return <path key={i} d={path} fill={palette[i % palette.length]} stroke="#FFFFFF" strokeWidth={1.2} />;
        })}
      </svg>
    );
  }

  const catCount = Math.max(
    chart.categories.length,
    ...chart.series.map((s) => s.values.length),
    1
  );
  const seriesCount = Math.max(1, chart.series.length);

  return (
    <svg width={safeW} height={safeH} viewBox={`0 0 ${safeW} ${safeH}`} className="block">
      <rect x={0} y={0} width={safeW} height={safeH} fill="rgba(255,255,255,0.92)" rx={4} />
      {chart.title && (
        <text x={safeW / 2} y={16} textAnchor="middle" fontSize={11} fontWeight={700} fill="#111827">
          {chart.title}
        </text>
      )}
      {/* Gridlines */}
      {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
        const gy = padTop + plotH * t;
        const labelVal = rawMax - span * t;
        return (
          <g key={idx}>
            <line x1={padLeft} y1={gy} x2={padLeft + plotW} y2={gy} stroke="#E5E7EB" strokeWidth={1} />
            <text x={padLeft - 4} y={gy + 3} textAnchor="end" fontSize={8} fill="#6B7280">
              {Math.abs(labelVal) >= 100 ? Math.round(labelVal) : Number(labelVal.toFixed(1))}
            </text>
          </g>
        );
      })}
      {/* Axes */}
      <line x1={padLeft} y1={padTop} x2={padLeft} y2={padTop + plotH} stroke="#9CA3AF" strokeWidth={1} />
      <line x1={padLeft} y1={toPlotY(0)} x2={padLeft + plotW} y2={toPlotY(0)} stroke="#9CA3AF" strokeWidth={1} />

      {/* Category labels */}
      {Array.from({ length: catCount }).map((_, cIdx) => {
        const cx = padLeft + ((cIdx + 0.5) / catCount) * plotW;
        const label = chart.categories[cIdx] ?? String(cIdx + 1);
        return (
          <text key={cIdx} x={cx} y={padTop + plotH + 11} textAnchor="middle" fontSize={8} fill="#4B5563">
            {label.slice(0, 12)}
          </text>
        );
      })}

      {/* Data rendering */}
      {chart.chartType === 'line' || chart.chartType === 'area'
        ? chart.series.map((s, sIdx) => {
            const pts = s.values.map((v, cIdx) => {
              const px = padLeft + ((cIdx + 0.5) / catCount) * plotW;
              const py = toPlotY(v);
              return { x: px, y: py };
            });
            if (pts.length === 0) return null;
            const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
            const baselineY = toPlotY(0);
            const areaD = `${d} L ${pts[pts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
            return (
              <g key={sIdx}>
                {chart.chartType === 'area' && <path d={areaD} fill={s.color} fillOpacity={0.22} />}
                <path d={d} fill="none" stroke={s.color} strokeWidth={2} />
                {pts.map((p, pIdx) => (
                  <circle key={pIdx} cx={p.x} cy={p.y} r={2.8} fill={s.color} stroke="#FFFFFF" strokeWidth={0.8} />
                ))}
              </g>
            );
          })
        : chart.series.map((s, sIdx) => {
            const groupW = plotW / catCount;
            const barW = Math.max(3, (groupW * 0.72) / seriesCount);
            const groupOffset = (groupW - barW * seriesCount) / 2;
            const zeroY = toPlotY(0);
            return (
              <g key={sIdx}>
                {s.values.map((v, cIdx) => {
                  const valY = toPlotY(v);
                  const topY = Math.min(zeroY, valY);
                  const barH = Math.max(1, Math.abs(zeroY - valY));
                  const bx = padLeft + cIdx * groupW + groupOffset + sIdx * barW;
                  return <rect key={cIdx} x={bx} y={topY} width={barW - 1} height={barH} fill={s.color} rx={1} />;
                })}
              </g>
            );
          })}

      {/* Legend */}
      {hasLegend && (
        <g transform={`translate(${padLeft}, ${safeH - 12})`}>
          {chart.series.slice(0, 5).map((s, idx) => {
            const lx = idx * Math.min(95, plotW / Math.max(1, Math.min(5, chart.series.length)));
            return (
              <g key={idx} transform={`translate(${lx}, 0)`}>
                <rect x={0} y={-6} width={7} height={7} fill={s.color} rx={1} />
                <text x={10} y={0} fontSize={8} fill="#374151">
                  {s.name.slice(0, 14)}
                </text>
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
};

function buildBackgroundCss(bg: SlideBackgroundSpec | undefined, fallbackColor?: string): React.CSSProperties {
  if (bg?.gradient && bg.gradient.stops.length >= 2) {
    const stops = bg.gradient.stops.map((s) => `${s.color} ${s.posPct.toFixed(1)}%`).join(', ');
    return {
      backgroundColor: bg.color || fallbackColor || '#FFFFFF',
      backgroundImage: `linear-gradient(${bg.gradient.angleDeg}deg, ${stops})`,
    };
  }
  return {
    backgroundColor: bg?.color || fallbackColor || '#FFFFFF',
  };
}

const SlideNodeView: React.FC<{
  fileId: string;
  node: SlideCanvasNode;
  idPrefix: string;
  searchQuery: string;
}> = ({ fileId, node, idPrefix, searchQuery }) => {
  const w = Math.max(1, node.wPt);
  const h = Math.max(1, node.hPt);
  const gradId = `${idPrefix}-grad-${node.id}`;
  const headMarkerId = `${idPrefix}-head-${node.id}`;
  const tailMarkerId = `${idPrefix}-tail-${node.id}`;

  const transforms: string[] = [];
  if (node.rotDeg) transforms.push(`rotate(${node.rotDeg}deg)`);
  if (node.kind !== 'connector') {
    if (node.flipH) transforms.push('scaleX(-1)');
    if (node.flipV) transforms.push('scaleY(-1)');
  }

  const baseBoxStyle: React.CSSProperties = {
    position: 'absolute',
    left: `${node.xPt}px`,
    top: `${node.yPt}px`,
    width: `${w}px`,
    height: `${h}px`,
    opacity: node.opacity !== undefined ? node.opacity : 1,
    transform: transforms.length > 0 ? transforms.join(' ') : undefined,
    transformOrigin: 'center center',
    zIndex: node.zIndex,
  };

  if (node.kind === 'image' && node.assetKey) {
    const crop = node.crop;
    const hasCrop = Boolean(crop && (crop.lPct || crop.tPct || crop.rPct || crop.bPct));
    let imgStyle: React.CSSProperties = {
      width: '100%',
      height: '100%',
      objectFit: 'fill',
      display: 'block',
    };
    if (hasCrop && crop) {
      const remW = Math.max(5, 100 - crop.lPct - crop.rPct);
      const remH = Math.max(5, 100 - crop.tPct - crop.bPct);
      const scaleX = 100 / remW;
      const scaleY = 100 / remH;
      imgStyle = {
        position: 'absolute',
        left: `${(-crop.lPct * scaleX).toFixed(2)}%`,
        top: `${(-crop.tPct * scaleY).toFixed(2)}%`,
        width: `${(100 * scaleX).toFixed(2)}%`,
        height: `${(100 * scaleY).toFixed(2)}%`,
        maxWidth: 'none',
        maxHeight: 'none',
        display: 'block',
      };
    }

    return (
      <div
        style={{
          ...baseBoxStyle,
          overflow: 'hidden',
          border: node.stroke ? `${node.stroke.widthPt}px solid ${node.stroke.color}` : undefined,
        }}
      >
        <AuthenticatedImg
          src={buildReaderAssetUrl(fileId, node.assetKey)}
          alt={node.alt || 'Slide graphic'}
          draggable={false}
          style={imgStyle}
        />
      </div>
    );
  }

  if (node.kind === 'table' && node.table) {
    const tbl = node.table;
    return (
      <div
        style={{
          ...baseBoxStyle,
          overflow: 'hidden',
        }}
      >
        <table
          style={{
            width: '100%',
            height: '100%',
            borderCollapse: 'collapse',
            tableLayout: 'fixed',
          }}
        >
          {tbl.colWidthsPct.length > 0 && (
            <colgroup>
              {tbl.colWidthsPct.map((pct, cIdx) => (
                <col key={cIdx} style={{ width: `${pct}%` }} />
              ))}
            </colgroup>
          )}
          <tbody>
            {tbl.rows.map((row, rIdx) => {
              const rowH = tbl.rowHeightsPt?.[rIdx];
              return (
                <tr key={rIdx} style={{ height: rowH ? `${rowH}px` : undefined }}>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      colSpan={cell.colSpan}
                      rowSpan={cell.rowSpan}
                      style={{
                        backgroundColor: cell.fillColor || (rIdx === 0 ? 'rgba(0,0,0,0.04)' : 'transparent'),
                        border: `${cell.borderWidthPt || 0.75}px solid ${cell.borderColor || '#CBD5E1'}`,
                        padding: '3px 5px',
                        verticalAlign: cell.vAlign || 'middle',
                        color: '#111827',
                        overflow: 'hidden',
                      }}
                    >
                      <ParagraphList
                        paragraphs={cell.paragraphs}
                        searchQuery={searchQuery}
                        defaultFontSizePt={11}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  if (node.kind === 'chart' && node.chart) {
    return (
      <div style={baseBoxStyle}>
        <ChartSvgRenderer chart={node.chart} w={w} h={h} />
      </div>
    );
  }

  if (node.kind === 'connector') {
    const strokeColor = node.stroke?.color || '#1F2937';
    const strokeWidth = Math.max(0.75, node.stroke?.widthPt || 1.25);
    const pad = Math.max(8, strokeWidth * 4);
    const x1 = node.flipH ? w : 0;
    const x2 = node.flipH ? 0 : w;
    const y1 = node.flipV ? h : 0;
    const y2 = node.flipV ? 0 : h;
    const dashArray = buildStrokeDashArray(node.stroke?.dash, strokeWidth);

    return (
      <svg
        style={{
          ...baseBoxStyle,
          left: `${node.xPt - pad}px`,
          top: `${node.yPt - pad}px`,
          width: `${w + pad * 2}px`,
          height: `${h + pad * 2}px`,
          overflow: 'visible',
          pointerEvents: 'none',
        }}
        viewBox={`${-pad} ${-pad} ${w + pad * 2} ${h + pad * 2}`}
      >
        <defs>
          {renderArrowMarker(headMarkerId, node.stroke?.headEnd, strokeColor, true)}
          {renderArrowMarker(tailMarkerId, node.stroke?.tailEnd, strokeColor, false)}
        </defs>
        <line
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeDasharray={dashArray}
          strokeLinecap="round"
          markerStart={node.stroke?.headEnd && node.stroke.headEnd !== 'none' ? `url(#${headMarkerId})` : undefined}
          markerEnd={node.stroke?.tailEnd && node.stroke.tailEnd !== 'none' ? `url(#${tailMarkerId})` : undefined}
        />
      </svg>
    );
  }

  // Shape / TextBox layer
  const hasVisibleFill = Boolean(node.fill && node.fill.type !== 'none');
  const hasVisibleStroke = Boolean(node.stroke && node.stroke.widthPt > 0);
  const fillPaint = buildFillPaint(node.fill, gradId);
  const strokeColor = node.stroke?.color || 'none';
  const strokeW = node.stroke?.widthPt || 0;
  const dashArray = node.stroke ? buildStrokeDashArray(node.stroke.dash, strokeW) : undefined;
  const preset = (node.presetGeom || 'rect').toLowerCase();
  const presetPath = buildPresetShapeSvgPath(preset, w, h);
  const insets = node.textInsetsPt || { l: 6, r: 6, t: 4, b: 4 };

  const flexJustify =
    node.textVAlign === 'middle' ? 'center' : node.textVAlign === 'bottom' ? 'flex-end' : 'flex-start';

  // Counter-flip text if container is flipped so text remains legible
  const textUnflipTransforms: string[] = [];
  if (node.flipH) textUnflipTransforms.push('scaleX(-1)');
  if (node.flipV) textUnflipTransforms.push('scaleY(-1)');

  return (
    <div style={baseBoxStyle}>
      {(hasVisibleFill || hasVisibleStroke || node.customSvgPath) && (
        <svg
          width={w}
          height={h}
          viewBox={
            node.customSvgPath && node.customPathW && node.customPathH
              ? `0 0 ${node.customPathW} ${node.customPathH}`
              : `0 0 ${w} ${h}`
          }
          preserveAspectRatio={node.customSvgPath ? 'none' : 'none'}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            overflow: 'visible',
            pointerEvents: 'none',
          }}
        >
          {node.fill?.type === 'gradient' && node.fill.gradient && node.fill.gradient.stops.length >= 2 && (
            <defs>
              <linearGradient
                id={gradId}
                gradientTransform={`rotate(${node.fill.gradient.angleDeg || 90}, 0.5, 0.5)`}
              >
                {node.fill.gradient.stops.map((st, idx) => (
                  <stop key={idx} offset={`${st.posPct}%`} stopColor={st.color} />
                ))}
              </linearGradient>
            </defs>
          )}
          {node.customSvgPath ? (
            <path
              d={node.customSvgPath}
              fill={fillPaint}
              fillOpacity={node.fill?.opacity ?? 1}
              stroke={hasVisibleStroke ? strokeColor : 'none'}
              strokeWidth={
                hasVisibleStroke && node.customPathW
                  ? strokeW * (node.customPathW / Math.max(1, w))
                  : strokeW
              }
              strokeDasharray={dashArray}
            />
          ) : preset === 'ellipse' ? (
            <ellipse
              cx={w / 2}
              cy={h / 2}
              rx={Math.max(0.5, w / 2 - strokeW / 2)}
              ry={Math.max(0.5, h / 2 - strokeW / 2)}
              fill={fillPaint}
              fillOpacity={node.fill?.opacity ?? 1}
              stroke={hasVisibleStroke ? strokeColor : 'none'}
              strokeWidth={strokeW}
              strokeDasharray={dashArray}
            />
          ) : presetPath ? (
            <path
              d={presetPath}
              fill={fillPaint}
              fillOpacity={node.fill?.opacity ?? 1}
              stroke={hasVisibleStroke ? strokeColor : 'none'}
              strokeWidth={strokeW}
              strokeDasharray={dashArray}
              strokeLinejoin="round"
            />
          ) : (
            <rect
              x={strokeW / 2}
              y={strokeW / 2}
              width={Math.max(1, w - strokeW)}
              height={Math.max(1, h - strokeW)}
              rx={preset === 'roundrect' ? Math.min(12, Math.min(w, h) * 0.14) : 0}
              ry={preset === 'roundrect' ? Math.min(12, Math.min(w, h) * 0.14) : 0}
              fill={fillPaint}
              fillOpacity={node.fill?.opacity ?? 1}
              stroke={hasVisibleStroke ? strokeColor : 'none'}
              strokeWidth={strokeW}
              strokeDasharray={dashArray}
            />
          )}
        </svg>
      )}

      {node.paragraphs && node.paragraphs.length > 0 && (
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: flexJustify,
            padding: `${insets.t}px ${insets.r}px ${insets.b}px ${insets.l}px`,
            color: '#111827',
            overflow: 'visible',
            transform: textUnflipTransforms.length > 0 ? textUnflipTransforms.join(' ') : undefined,
          }}
        >
          <ParagraphList paragraphs={node.paragraphs} searchQuery={searchQuery} />
        </div>
      )}
    </div>
  );
};

export const SlideCanvasStage: React.FC<SlideCanvasStageProps> = React.memo(
  ({
    fileId,
    slide,
    scale,
    searchQuery = '',
    interactive = true,
    idPrefix = 'slide',
    showShadow = true,
  }) => {
    const baseW = Math.max(120, slide.slideWidthPt || 960);
    const baseH = Math.max(90, slide.slideHeightPt || 540);
    const safeScale = Math.max(0.05, Math.min(6, scale));
    const displayW = Math.max(1, Math.round(baseW * safeScale));
    const displayH = Math.max(1, Math.round(baseH * safeScale));

    const sortedLayers = React.useMemo(() => {
      if (!slide.layers || slide.layers.length === 0) return [];
      return [...slide.layers].sort((a, b) => a.zIndex - b.zIndex);
    }, [slide.layers]);

    const bgStyle = buildBackgroundCss(slide.background, slide.backgroundColor);

    return (
      <div
        className="relative shrink-0 overflow-hidden"
        style={{
          width: `${displayW}px`,
          height: `${displayH}px`,
          borderRadius: safeScale >= 0.4 ? '6px' : '3px',
          boxShadow: showShadow
            ? '0 14px 36px -10px rgba(0, 0, 0, 0.42), 0 0 0 1px rgba(15, 23, 42, 0.14)'
            : '0 0 0 1px rgba(15, 23, 42, 0.15)',
          backgroundColor: '#FFFFFF',
          userSelect: interactive ? 'text' : 'none',
          pointerEvents: interactive ? 'auto' : 'none',
        }}
      >
        <div
          className="pr-slide-stage"
          style={{
            position: 'relative',
            width: `${baseW}px`,
            height: `${baseH}px`,
            transform: `scale(${safeScale})`,
            transformOrigin: 'top left',
            overflow: 'hidden',
            colorScheme: 'light',
            color: '#111827',
            fontFamily: "'Calibri', 'Carlito', 'Segoe UI', 'Liberation Sans', Arial, sans-serif",
            ...bgStyle,
          }}
        >
          {/* Background embedded image layer (master/layout/slide) */}
          {slide.background?.imageAssetKey && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 0,
                pointerEvents: 'none',
                opacity: slide.background.opacity ?? 1,
              }}
            >
              <AuthenticatedImg
                src={buildReaderAssetUrl(fileId, slide.background.imageAssetKey)}
                alt="Slide background"
                draggable={false}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            </div>
          )}

          {/* Positioned OOXML / ODP layers */}
          {sortedLayers.length > 0 ? (
            sortedLayers.map((node) => (
              <SlideNodeView
                key={node.id}
                fileId={fileId}
                node={node}
                idPrefix={idPrefix}
                searchQuery={searchQuery}
              />
            ))
          ) : slide.elements.length > 0 ? (
            /* Simplified legacy .ppt fallback inside white aspect-ratio slide stage */
            <div
              style={{
                position: 'relative',
                zIndex: 2,
                padding: '36px 46px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                color: '#111827',
                height: '100%',
                overflow: 'hidden',
              }}
            >
              {slide.elements.map((el, idx) => {
                if (el.type === 'heading') {
                  return (
                    <h2 key={idx} style={{ fontSize: '26px', fontWeight: 700, lineHeight: 1.25, color: '#0F172A', margin: 0 }}>
                      {renderHighlightedString(el.text || '', searchQuery)}
                    </h2>
                  );
                }
                if (el.type === 'text') {
                  return (
                    <p key={idx} style={{ fontSize: '15px', lineHeight: 1.45, color: '#1F2937', margin: 0 }}>
                      {renderHighlightedString(el.text || '', searchQuery)}
                    </p>
                  );
                }
                if (el.type === 'list' && el.items) {
                  return (
                    <ul key={idx} style={{ paddingLeft: '22px', margin: 0, fontSize: '15px', lineHeight: 1.45 }}>
                      {el.items.map((item, i) => (
                        <li key={i}>{renderHighlightedString(item, searchQuery)}</li>
                      ))}
                    </ul>
                  );
                }
                if (el.type === 'image' && el.assetKey) {
                  return (
                    <div key={idx} style={{ maxHeight: '50%', display: 'flex', justifyContent: 'center' }}>
                      <AuthenticatedImg
                        src={buildReaderAssetUrl(fileId, el.assetKey)}
                        alt={el.alt || 'Slide graphic'}
                        style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }}
                      />
                    </div>
                  );
                }
                return null;
              })}
            </div>
          ) : (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#64748B',
                fontSize: '15px',
              }}
            >
              Slide {slide.index + 1}
            </div>
          )}
        </div>
      </div>
    );
  }
);
SlideCanvasStage.displayName = 'SlideCanvasStage';

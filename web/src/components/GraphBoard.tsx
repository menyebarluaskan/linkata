import { useEffect, useMemo, useRef, useState } from 'react';
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  SimulationLinkDatum,
  SimulationNodeDatum,
} from 'd3-force';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { BoardEdge, BoardNode } from '../types/game';

interface GraphBoardProps {
  nodes: BoardNode[];
  edges: BoardEdge[];
  selectedWord: string | null;
  lastAddedWord: string | null;
  won: boolean;
  onSelectWord: (word: string | null) => void;
}

interface SimNode extends SimulationNodeDatum {
  id: string;
  data: BoardNode;
  width: number;
  height: number;
  fontSize: number;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  score: number;
  onPath: boolean;
  sourceId: string;
  targetId: string;
}

const DEFAULT_DESKTOP_WIDTH = 920;
const DEFAULT_DESKTOP_HEIGHT = 540;

function pillDimensions(
  word: string,
  isEndpoint: boolean,
  isCompact: boolean
): { width: number; height: number; fontSize: number } {
  if (isCompact) {
    return isEndpoint
      ? {
          width: Math.max(116, Math.min(250, word.length * 11.8 + 42)),
          height: 48,
          fontSize: 18,
        }
      : {
          width: Math.max(96, Math.min(240, word.length * 11.2 + 38)),
          height: 42,
          fontSize: 17,
        };
  }
  return isEndpoint
    ? {
        width: Math.max(96, Math.min(200, word.length * 9.0 + 30)),
        height: 38,
        fontSize: 14,
      }
    : {
        width: Math.max(76, Math.min(200, word.length * 9.0 + 30)),
        height: 32,
        fontSize: 13,
      };
}

function clampNodePos(
  sn: Pick<SimNode, 'width' | 'height'>,
  x: number,
  y: number,
  boardWidth: number,
  boardHeight: number,
  isPortrait: boolean
): { x: number; y: number } {
  const padX = Math.min(sn.width / 2 + 10, boardWidth * 0.32);
  const topPad = isPortrait ? Math.max(sn.height / 2 + 54, 72) : sn.height / 2 + 12;
  const bottomPad = sn.height / 2 + 14;
  return {
    x: Math.max(padX, Math.min(boardWidth - padX, x)),
    y: Math.max(topPad, Math.min(boardHeight - bottomPad, y)),
  };
}

export function GraphBoard({
  nodes,
  edges,
  selectedWord,
  lastAddedWord,
  won,
  onSelectWord,
}: GraphBoardProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const posCacheRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const puzzleSigRef = useRef<string>('');

  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      return { width: Math.max(320, window.innerWidth - 32), height: 480 };
    }
    return { width: DEFAULT_DESKTOP_WIDTH, height: DEFAULT_DESKTOP_HEIGHT };
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = (width: number, height: number) => {
      const rw = Math.round(width);
      const rh = Math.round(height);
      if (rw <= 0 || rh <= 0) return;
      setContainerSize((prev) =>
        Math.abs(prev.width - rw) < 2 && Math.abs(prev.height - rh) < 2
          ? prev
          : { width: rw, height: rh }
      );
    };

    const rect = el.getBoundingClientRect();
    updateSize(rect.width, rect.height);

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const isCompact = containerSize.width < 640;
  const boardWidth = isCompact
    ? 420
    : Math.round(Math.min(DEFAULT_DESKTOP_WIDTH, Math.max(680, containerSize.width)));
  const aspect = containerSize.height / Math.max(1, containerSize.width);
  const boardHeight = Math.round(
    Math.max(
      isCompact ? 420 : 440,
      Math.min(isCompact ? 720 : 620, boardWidth * aspect)
    )
  );
  const isPortrait = isCompact && boardHeight > boardWidth;
  const prevLayoutRef = useRef({ width: boardWidth, height: boardHeight, isPortrait });

  const [renderNodes, setRenderNodes] = useState<SimNode[]>([]);
  const [renderLinks, setRenderLinks] = useState<
    Array<{ source: SimNode; target: SimNode; score: number; onPath: boolean }>
  >([]);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragStateRef = useRef<{
    type: 'node' | 'pan';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const simRef = useRef<ReturnType<typeof forceSimulation<SimNode>> | null>(null);
  const simNodesMapRef = useRef<Map<string, SimNode>>(new Map());

  const puzzleSig = useMemo(() => {
    const start = nodes.find((n) => n.role === 'start')?.word ?? '';
    const end = nodes.find((n) => n.role === 'end')?.word ?? '';
    return `${start}::${end}`;
  }, [nodes]);

  useEffect(() => {
    if (puzzleSigRef.current !== puzzleSig) {
      puzzleSigRef.current = puzzleSig;
      posCacheRef.current.clear();
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [puzzleSig]);

  useEffect(() => {
    if (nodes.length === 0) {
      setRenderNodes([]);
      setRenderLinks([]);
      return;
    }

    const cache = posCacheRef.current;
    const prevLayout = prevLayoutRef.current;
    if (prevLayout.isPortrait !== isPortrait) {
      cache.clear();
    } else if (prevLayout.width !== boardWidth || prevLayout.height !== boardHeight) {
      const sx = boardWidth / Math.max(1, prevLayout.width);
      const sy = boardHeight / Math.max(1, prevLayout.height);
      for (const [key, pos] of cache.entries()) {
        cache.set(key, { x: pos.x * sx, y: pos.y * sy });
      }
    }
    prevLayoutRef.current = { width: boardWidth, height: boardHeight, isPortrait };

    const startPos = isPortrait
      ? { x: boardWidth * 0.5, y: Math.max(92, boardHeight * 0.16) }
      : { x: boardWidth * 0.15, y: boardHeight * 0.5 };
    const endPos = isPortrait
      ? { x: boardWidth * 0.5, y: boardHeight * 0.86 }
      : { x: boardWidth * 0.85, y: boardHeight * 0.5 };

    // Helper to find strongest connected neighbor that already has cached coordinates
    const findAnchorPos = (word: string): { x: number; y: number } | null => {
      let bestScore = -1;
      let bestPos: { x: number; y: number } | null = null;
      for (const e of edges) {
        let other: string | null = null;
        if (e.source === word) other = e.target;
        else if (e.target === word) other = e.source;
        if (other && cache.has(other) && e.score > bestScore) {
          bestScore = e.score;
          bestPos = cache.get(other)!;
        }
      }
      return bestPos;
    };

    const simNodes: SimNode[] = nodes.map((n, idx) => {
      const isEndpoint = n.role === 'start' || n.role === 'end';
      const dims = pillDimensions(n.word, isEndpoint, isCompact);

      if (n.role === 'start') {
        return {
          id: n.word,
          data: n,
          width: dims.width,
          height: dims.height,
          fontSize: dims.fontSize,
          x: startPos.x,
          y: startPos.y,
          fx: startPos.x,
          fy: startPos.y,
        };
      }
      if (n.role === 'end') {
        return {
          id: n.word,
          data: n,
          width: dims.width,
          height: dims.height,
          fontSize: dims.fontSize,
          x: endPos.x,
          y: endPos.y,
          fx: endPos.x,
          fy: endPos.y,
        };
      }

      const existing = cache.get(n.word);
      let x = existing?.x;
      let y = existing?.y;

      if (x === undefined || y === undefined) {
        const anchor = findAnchorPos(n.word);
        const jitterX = (((idx * 37) % 100) - 50) * 0.7;
        const jitterY = (((idx * 53) % 100) - 50) * 0.7;
        if (anchor) {
          x = anchor.x + jitterX;
          y = anchor.y + jitterY;
        } else {
          x = boardWidth * 0.5 + jitterX * 1.4;
          y = boardHeight * 0.5 + jitterY * 1.4;
        }
      }

      return {
        id: n.word,
        data: n,
        width: dims.width,
        height: dims.height,
        fontSize: dims.fontSize,
        x,
        y,
      };
    });

    const nodeMap = new Map<string, SimNode>();
    for (const sn of simNodes) {
      nodeMap.set(sn.id, sn);
    }
    simNodesMapRef.current = nodeMap;

    const simLinks: SimLink[] = edges
      .filter((e) => nodeMap.has(e.source) && nodeMap.has(e.target))
      .map((e) => ({
        source: e.source,
        target: e.target,
        sourceId: e.source,
        targetId: e.target,
        score: e.score,
        onPath: e.onPath,
      }));

    simRef.current?.stop();

    const sim = forceSimulation<SimNode>(simNodes)
      .force(
        'link',
        forceLink<SimNode, SimLink>(simLinks)
          .id((d) => d.id)
          .distance((l) =>
            isCompact ? Math.max(78, 145 - l.score * 70) : Math.max(82, 165 - l.score * 90)
          )
          .strength((l) => 0.35 + l.score * 0.4)
      )
      .force(
        'charge',
        forceManyBody<SimNode>()
          .strength(isCompact ? -190 : -230)
          .distanceMax(isCompact ? 280 : 340)
      )
      .force(
        'collide',
        forceCollide<SimNode>(
          (d) => Math.max(d.width * 0.52, d.height * 0.65) + (isCompact ? 8 : 10)
        ).iterations(2)
      )
      .force(
        'x',
        forceX<SimNode>((d) => {
          if (isPortrait) return boardWidth * 0.5;
          if (d.data.cluster === 'start') return boardWidth * 0.3;
          if (d.data.cluster === 'end') return boardWidth * 0.7;
          return boardWidth * 0.5;
        }).strength(0.08)
      )
      .force(
        'y',
        forceY<SimNode>((d) => {
          if (!isPortrait) return boardHeight * 0.5;
          if (d.data.cluster === 'start') return boardHeight * 0.34;
          if (d.data.cluster === 'end') return boardHeight * 0.66;
          return boardHeight * 0.5;
        }).strength(0.08)
      )
      .alphaDecay(0.035);

    simRef.current = sim;

    const syncRender = () => {
      for (const sn of simNodes) {
        if (sn.x !== undefined && sn.y !== undefined) {
          // Keep nodes gently within board bounds
          const clamped = clampNodePos(sn, sn.x, sn.y, boardWidth, boardHeight, isPortrait);
          sn.x = clamped.x;
          sn.y = clamped.y;
          cache.set(sn.id, { x: sn.x, y: sn.y });
        }
      }
      setRenderNodes([...simNodes]);
      setRenderLinks(
        simLinks
          .map((l) => {
            const src =
              typeof l.source === 'object' ? l.source : nodeMap.get(l.sourceId);
            const tgt =
              typeof l.target === 'object' ? l.target : nodeMap.get(l.targetId);
            if (!src || !tgt) return null;
            return {
              source: src,
              target: tgt,
              score: l.score,
              onPath: l.onPath,
            };
          })
          .filter(
            (item): item is { source: SimNode; target: SimNode; score: number; onPath: boolean } =>
              item !== null
          )
      );
    };

    sim.on('tick', syncRender);
    // Warm up a few ticks immediately so new nodes start smoothly
    for (let i = 0; i < 12; i++) sim.tick();
    syncRender();

    return () => {
      sim.stop();
    };
  }, [nodes, edges, boardWidth, boardHeight, isCompact, isPortrait]);

  const getSvgMetrics = () => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scale = Math.min(rect.width / boardWidth, rect.height / boardHeight);
    const offsetX = (rect.width - boardWidth * scale) / 2;
    const offsetY = (rect.height - boardHeight * scale) / 2;
    return { rect, scale, offsetX, offsetY };
  };

  const clientToBoardCoords = (clientX: number, clientY: number) => {
    const metrics = getSvgMetrics();
    if (!metrics) return { x: boardWidth / 2, y: boardHeight / 2 };
    const { rect, scale, offsetX, offsetY } = metrics;
    const viewX = (clientX - rect.left - offsetX) / scale;
    const viewY = (clientY - rect.top - offsetY) / scale;
    return {
      x: (viewX - boardWidth / 2 - pan.x) / zoom + boardWidth / 2,
      y: (viewY - boardHeight / 2 - pan.y) / zoom + boardHeight / 2,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    if (drag.type === 'pan') {
      const scale = getSvgMetrics()?.scale ?? 1;
      const dx = (e.clientX - drag.startClientX) / scale;
      const dy = (e.clientY - drag.startClientY) / scale;
      setPan({ x: drag.startPanX + dx, y: drag.startPanY + dy });
      return;
    }
    if (drag.type === 'node' && drag.nodeId) {
      const node = simNodesMapRef.current.get(drag.nodeId);
      if (!node) return;
      const pt = clientToBoardCoords(e.clientX, e.clientY);
      const clamped = clampNodePos(node, pt.x, pt.y, boardWidth, boardHeight, isPortrait);
      node.fx = clamped.x;
      node.fy = clamped.y;
      simRef.current?.alpha(0.25).restart();
    }
  };

  const handlePointerUp = () => {
    const drag = dragStateRef.current;
    if (drag?.type === 'node' && drag.nodeId) {
      const node = simNodesMapRef.current.get(drag.nodeId);
      if (node && node.data.role === 'player') {
        node.fx = undefined;
        node.fy = undefined;
      }
    }
    dragStateRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    setZoom((z) => Math.max(0.5, Math.min(2.2, Number((z + delta).toFixed(2)))));
  };

  const nodeStyle = (n: BoardNode) => {
    const isSelected = selectedWord === n.word;
    const isLastAdded = lastAddedWord === n.word;

    if (n.role === 'start') {
      return {
        fill: '#0D9488',
        stroke: isSelected ? '#115E59' : '#0F766E',
        text: '#FFFFFF',
      };
    }
    if (n.role === 'end') {
      return {
        fill: '#EA580C',
        stroke: isSelected ? '#9A3412' : '#C2410C',
        text: '#FFFFFF',
      };
    }

    if (n.onPath && won) {
      return {
        fill: '#10B981',
        stroke: '#047857',
        text: '#FFFFFF',
      };
    }

    if (n.cluster === 'start') {
      return {
        fill: '#CCFBF1',
        stroke: isSelected || isLastAdded ? '#0D9488' : '#5EEAD4',
        text: '#134E4A',
      };
    }
    if (n.cluster === 'end') {
      return {
        fill: '#FFEDD5',
        stroke: isSelected || isLastAdded ? '#EA580C' : '#FDBA74',
        text: '#7C2D12',
      };
    }
    return {
      fill: '#F5F5F4',
      stroke: isSelected || isLastAdded ? '#57534E' : '#D6D3D1',
      text: '#292524',
    };
  };

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden rounded-2xl border border-stone-200/90 bg-white/95 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/95"
    >
      {/* Subtle dot grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-40 dark:opacity-20"
        style={{
          backgroundImage: 'radial-gradient(#a8a29e 1px, transparent 1px)',
          backgroundSize: '22px 22px',
        }}
      />

      {/* Legend + zoom controls */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-teal-800 shadow-xs ring-1 ring-teal-200 dark:bg-zinc-900/90 dark:text-teal-300 dark:ring-teal-800">
          <span className="h-2 w-2 rounded-full bg-teal-600" />
          Awal
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-orange-800 shadow-xs ring-1 ring-orange-200 dark:bg-zinc-900/90 dark:text-orange-300 dark:ring-orange-800">
          <span className="h-2 w-2 rounded-full bg-orange-600" />
          Tujuan
        </span>
        {won && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50/95 px-2.5 py-1 text-emerald-800 shadow-xs ring-1 ring-emerald-300 dark:bg-emerald-950/90 dark:text-emerald-300 dark:ring-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Rantai Terhubung
          </span>
        )}
      </div>

      <div className="absolute right-3 top-3 z-10 flex items-center gap-1 rounded-xl border border-stone-200 bg-white/90 p-1 shadow-xs backdrop-blur-xs dark:border-zinc-800 dark:bg-zinc-900/90">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))))}
          aria-label="Perbesar"
          title="Perbesar"
          className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
          aria-label="Perkecil"
          title="Perkecil"
          className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          aria-label="Reset Tampilan"
          title="Reset Tampilan"
          className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${boardWidth} ${boardHeight}`}
        className="h-full w-full touch-none select-none cursor-grab active:cursor-grabbing"
        onWheel={handleWheel}
        onPointerDown={(e) => {
          if (e.target === svgRef.current) {
            onSelectWord(null);
            dragStateRef.current = {
              type: 'pan',
              startClientX: e.clientX,
              startClientY: e.clientY,
              startPanX: pan.x,
              startPanY: pan.y,
            };
          }
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        <g
          transform={`translate(${boardWidth / 2 + pan.x}, ${boardHeight / 2 + pan.y}) scale(${zoom}) translate(${-boardWidth / 2}, ${-boardHeight / 2})`}
        >
          {/* Edges */}
          {renderLinks.map((link) => {
            const x1 = link.source.x ?? 0;
            const y1 = link.source.y ?? 0;
            const x2 = link.target.x ?? 0;
            const y2 = link.target.y ?? 0;
            const isHighlighted =
              selectedWord !== null &&
              (link.source.id === selectedWord || link.target.id === selectedWord);
            const isDimmed = selectedWord !== null && !isHighlighted && !link.onPath;
            const pct = Math.round(link.score * 100);

            let stroke = '#78716C';
            if (link.onPath && won) stroke = '#10B981';
            else if (isHighlighted) stroke = '#0D9488';

            const strokeWidth = link.onPath && won
              ? 4
              : isHighlighted
                ? 3
                : 1.3 + (link.score - 0.35) * 3.5;

            const opacity = isDimmed ? 0.18 : link.onPath && won ? 0.95 : isHighlighted ? 0.95 : 0.35 + link.score * 0.45;

            return (
              <g key={`${link.source.id}-${link.target.id}`}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeOpacity={opacity}
                  strokeLinecap="round"
                  className={link.onPath && won ? 'win-edge-glow' : undefined}
                />
                {(isHighlighted || (link.onPath && won)) && (
                  <g transform={`translate(${(x1 + x2) / 2}, ${(y1 + y2) / 2})`}>
                    <rect
                      x={isCompact ? -25 : -20}
                      y={isCompact ? -13 : -11}
                      width={isCompact ? 50 : 40}
                      height={isCompact ? 26 : 22}
                      rx={isCompact ? 13 : 11}
                      fill={link.onPath && won ? '#ECFDF5' : '#FFFFFF'}
                      stroke={link.onPath && won ? '#10B981' : '#0D9488'}
                      strokeWidth={1.2}
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={isCompact ? 13 : 11}
                      fontWeight={700}
                      className="font-mono-num"
                      fill={link.onPath && won ? '#047857' : '#0F766E'}
                    >
                      {pct}%
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {renderNodes.map((sn) => {
            const x = sn.x ?? boardWidth / 2;
            const y = sn.y ?? boardHeight / 2;
            const st = nodeStyle(sn.data);
            const isSelected = selectedWord === sn.id;
            const isConnectedToSelected =
              selectedWord !== null &&
              renderLinks.some(
                (l) =>
                  (l.source.id === selectedWord && l.target.id === sn.id) ||
                  (l.target.id === selectedWord && l.source.id === sn.id)
              );
            const isDimmed =
              selectedWord !== null && !isSelected && !isConnectedToSelected && !sn.data.onPath;

            return (
              <g
                key={sn.id}
                transform={`translate(${x}, ${y})`}
                opacity={isDimmed ? 0.38 : 1}
                className="cursor-pointer"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelectWord(sn.id);
                  dragStateRef.current = {
                    type: 'node',
                    nodeId: sn.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    startPanX: pan.x,
                    startPanY: pan.y,
                  };
                }}
              >
                {isSelected && (
                  <rect
                    x={-sn.width / 2 - 4}
                    y={-sn.height / 2 - 4}
                    width={sn.width + 8}
                    height={sn.height + 8}
                    rx={sn.height / 2 + 4}
                    fill="none"
                    stroke={st.stroke}
                    strokeWidth={2}
                    strokeDasharray="4 3"
                  />
                )}
                <rect
                  x={-sn.width / 2}
                  y={-sn.height / 2}
                  width={sn.width}
                  height={sn.height}
                  rx={sn.height / 2}
                  fill={st.fill}
                  stroke={st.stroke}
                  strokeWidth={isSelected || sn.data.role !== 'player' ? 2 : 1.5}
                />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={sn.fontSize}
                  fontWeight={sn.data.role !== 'player' ? 700 : 600}
                  fill={st.text}
                  style={{ textTransform: 'capitalize', pointerEvents: 'none' }}
                >
                  {sn.id}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

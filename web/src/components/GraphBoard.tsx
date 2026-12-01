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
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  score: number;
  onPath: boolean;
  sourceId: string;
  targetId: string;
}

const BOARD_WIDTH = 920;
const BOARD_HEIGHT = 540;

function pillWidth(word: string, isEndpoint: boolean): number {
  const base = word.length * 8.6 + 28;
  return Math.max(isEndpoint ? 92 : 72, Math.min(180, base));
}

export function GraphBoard({
  nodes,
  edges,
  selectedWord,
  lastAddedWord,
  won,
  onSelectWord,
}: GraphBoardProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const posCacheRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const puzzleSigRef = useRef<string>('');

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
      const existing = cache.get(n.word);
      let x = existing?.x;
      let y = existing?.y;

      if (x === undefined || y === undefined) {
        if (n.role === 'start') {
          x = BOARD_WIDTH * 0.16;
          y = BOARD_HEIGHT * 0.5;
        } else if (n.role === 'end') {
          x = BOARD_WIDTH * 0.84;
          y = BOARD_HEIGHT * 0.5;
        } else {
          const anchor = findAnchorPos(n.word);
          const jitterX = (((idx * 37) % 100) - 50) * 0.8;
          const jitterY = (((idx * 53) % 100) - 50) * 0.8;
          if (anchor) {
            x = anchor.x + jitterX;
            y = anchor.y + jitterY;
          } else {
            x = BOARD_WIDTH * 0.5 + jitterX * 1.6;
            y = BOARD_HEIGHT * 0.5 + jitterY * 1.6;
          }
        }
      }

      return {
        id: n.word,
        data: n,
        width: pillWidth(n.word, isEndpoint),
        height: isEndpoint ? 36 : 30,
        x,
        y,
        fx: n.role === 'start' ? BOARD_WIDTH * 0.14 : n.role === 'end' ? BOARD_WIDTH * 0.86 : undefined,
        fy: n.role === 'start' || n.role === 'end' ? BOARD_HEIGHT * 0.5 : undefined,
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
          .distance((l) => Math.max(82, 165 - l.score * 90))
          .strength((l) => 0.35 + l.score * 0.4)
      )
      .force('charge', forceManyBody<SimNode>().strength(-230).distanceMax(340))
      .force(
        'collide',
        forceCollide<SimNode>((d) => d.width * 0.54 + 10).iterations(2)
      )
      .force(
        'x',
        forceX<SimNode>((d) => {
          if (d.data.cluster === 'start') return BOARD_WIDTH * 0.3;
          if (d.data.cluster === 'end') return BOARD_WIDTH * 0.7;
          return BOARD_WIDTH * 0.5;
        }).strength(0.08)
      )
      .force('y', forceY<SimNode>(BOARD_HEIGHT * 0.5).strength(0.08))
      .alphaDecay(0.035);

    simRef.current = sim;

    const syncRender = () => {
      for (const sn of simNodes) {
        if (sn.x !== undefined && sn.y !== undefined) {
          // Keep nodes gently within board bounds
          sn.x = Math.max(60, Math.min(BOARD_WIDTH - 60, sn.x));
          sn.y = Math.max(36, Math.min(BOARD_HEIGHT - 36, sn.y));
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
  }, [nodes, edges]);

  const clientToBoardCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: BOARD_WIDTH / 2, y: BOARD_HEIGHT / 2 };
    const rect = svg.getBoundingClientRect();
    const viewX = ((clientX - rect.left) / rect.width) * BOARD_WIDTH;
    const viewY = ((clientY - rect.top) / rect.height) * BOARD_HEIGHT;
    return {
      x: (viewX - BOARD_WIDTH / 2 - pan.x) / zoom + BOARD_WIDTH / 2,
      y: (viewY - BOARD_HEIGHT / 2 - pan.y) / zoom + BOARD_HEIGHT / 2,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    if (drag.type === 'pan') {
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      setPan({ x: drag.startPanX + dx, y: drag.startPanY + dy });
      return;
    }
    if (drag.type === 'node' && drag.nodeId) {
      const node = simNodesMapRef.current.get(drag.nodeId);
      if (!node) return;
      const pt = clientToBoardCoords(e.clientX, e.clientY);
      node.fx = Math.max(60, Math.min(BOARD_WIDTH - 60, pt.x));
      node.fy = Math.max(36, Math.min(BOARD_HEIGHT - 36, pt.y));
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
    setZoom((z) => Math.max(0.6, Math.min(2.2, Number((z + delta).toFixed(2)))));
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
    <div className="relative h-full w-full overflow-hidden rounded-2xl border border-stone-200/90 bg-white/95 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/95">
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
          onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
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
        viewBox={`0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`}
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
          transform={`translate(${BOARD_WIDTH / 2 + pan.x}, ${BOARD_HEIGHT / 2 + pan.y}) scale(${zoom}) translate(${-BOARD_WIDTH / 2}, ${-BOARD_HEIGHT / 2})`}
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
                      x={-18}
                      y={-10}
                      width={36}
                      height={20}
                      rx={10}
                      fill={link.onPath && won ? '#ECFDF5' : '#FFFFFF'}
                      stroke={link.onPath && won ? '#10B981' : '#0D9488'}
                      strokeWidth={1.2}
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={10}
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
            const x = sn.x ?? BOARD_WIDTH / 2;
            const y = sn.y ?? BOARD_HEIGHT / 2;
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
                  fontSize={sn.data.role !== 'player' ? 13 : 12}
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

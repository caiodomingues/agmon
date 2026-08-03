import { useEffect, useMemo } from 'react';
import ReactFlow, { Background, Controls, MarkerType, useNodesState } from 'reactflow';
import type { Edge, Node } from 'reactflow';
import 'reactflow/dist/style.css';
import dagre from '@dagrejs/dagre';
import type { HarnessDef, ProcessNode } from '../types';
import { HarnessNode, MAX_AGENT_ROWS, type HarnessNodeData } from './HarnessNode';
import { AgentNode, type AgentNodeData } from './AgentNode';

const NODE_TYPES = { harness: HarnessNode, agent: AgentNode };
const NODE_W = 230;
const NODE_H = 92;
const AGENT_ROW_H = 17;
const AGENT_W = 150;
const AGENT_H = 26;
const NEW_MS = 3000;
/** Subagents past this stay collapsed in the node's own list. */
const MAX_AGENT_NODES = 8;

type GraphNodeData = HarnessNodeData | AgentNodeData;

/** The in-card subagent list grows the node, and dagre needs that up front. */
function nodeHeight(node: ProcessNode): number {
  const agents = node.endedAt ? 0 : (node.session?.agents.length ?? 0);
  if (agents === 0) return NODE_H;
  const rows = Math.min(agents, MAX_AGENT_ROWS) + (agents > MAX_AGENT_ROWS ? 1 : 0);
  return NODE_H + rows * AGENT_ROW_H + 6;
}

export interface SessionExtras {
  kinds: string[];
  loop: string | null;
}

interface Props {
  processes: ProcessNode[];
  harnessById: Map<string, HarnessDef>;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  firstSeen: Map<string, number>;
  sessionExtras: Record<string, SessionExtras>;
}

export function ProcessGraph({
  processes,
  harnessById,
  selectedKey,
  onSelect,
  firstSeen,
  sessionExtras,
}: Props): JSX.Element {
  const { nodes: layout, edges } = useMemo(
    () => buildGraph(processes, harnessById, selectedKey, firstSeen, sessionExtras),
    [processes, harnessById, selectedKey, firstSeen, sessionExtras],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<GraphNodeData>([]);

  // Each poll rebuilds the node objects; carrying the measured size over keeps
  // React Flow from hiding nodes it would only re-measure on a size change.
  useEffect(() => {
    setNodes((prev) => {
      const measured = new Map(prev.map((n) => [n.id, { width: n.width, height: n.height }]));
      return layout.map((n) => ({ ...n, ...(measured.get(n.id) ?? {}) }));
    });
  }, [layout, setNodes]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      nodeTypes={NODE_TYPES}
      onNodeClick={(_, node) => onSelect(node.id)}
      fitView
      fitViewOptions={{ padding: 0.3, maxZoom: 1.2 }}
      proOptions={{ hideAttribution: true }}
      nodesDraggable={false}
      nodesConnectable={false}
      minZoom={0.2}
    >
      <Background color="#23262d" gap={24} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

function buildGraph(
  processes: ProcessNode[],
  harnessById: Map<string, HarnessDef>,
  selectedKey: string | null,
  firstSeen: Map<string, number>,
  sessionExtras: Record<string, SessionExtras>,
): { nodes: Node<GraphNodeData>[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 30, ranksep: 60 });
  g.setDefaultEdgeLabel(() => ({}));

  const keys = new Set(processes.map((p) => p.key));
  for (const p of processes) g.setNode(p.key, { width: NODE_W, height: nodeHeight(p) });
  for (const p of processes) {
    if (p.parentKey && keys.has(p.parentKey)) g.setEdge(p.parentKey, p.key);
  }
  // Subagents are laid out as children of the process that spawned them.
  const agentOwners = new Map<string, ProcessNode>();
  for (const p of processes) {
    if (p.endedAt) continue;
    for (const a of (p.session?.agents ?? []).slice(0, MAX_AGENT_NODES)) {
      const id = agentNodeId(p.key, a.id);
      agentOwners.set(id, p);
      g.setNode(id, { width: AGENT_W, height: AGENT_H });
      g.setEdge(p.key, id);
    }
  }
  dagre.layout(g);

  const now = Date.now();
  const nodes: Node<GraphNodeData>[] = processes.map((p) => {
    const pos = g.node(p.key);
    const extras = p.session ? sessionExtras[p.session.sessionId] : undefined;
    return {
      id: p.key,
      type: 'harness',
      position: { x: pos.x - NODE_W / 2, y: pos.y - nodeHeight(p) / 2 },
      data: {
        proc: p,
        harness: harnessById.get(p.harnessId),
        selected: p.key === selectedKey,
        isNew: now - (firstSeen.get(p.key) ?? 0) < NEW_MS && p.endedAt === null,
        recentKinds: extras?.kinds ?? [],
        loopLabel: extras?.loop ?? null,
      },
    };
  });

  for (const [id, owner] of agentOwners) {
    const pos = g.node(id);
    const agent = owner.session?.agents.find((a) => agentNodeId(owner.key, a.id) === id);
    if (!agent || !pos) continue;
    nodes.push({
      id,
      type: 'agent',
      position: { x: pos.x - AGENT_W / 2, y: pos.y - AGENT_H / 2 },
      data: { agent, color: harnessById.get(owner.harnessId)?.color ?? '#888' },
    });
  }

  const edges: Edge[] = processes
    .filter((p) => p.parentKey && keys.has(p.parentKey))
    .map((p) => {
      const color = harnessById.get(p.harnessId)?.color ?? '#666';
      const active = p.endedAt === null && p.activity.state === 'active';
      const opacity = p.endedAt ? 0.3 : active ? 0.9 : 0.5;
      return {
        id: `${p.parentKey}->${p.key}`,
        source: p.parentKey!,
        target: p.key,
        animated: active,
        style: { stroke: color, opacity, strokeWidth: active ? 2 : 1 },
        markerEnd: { type: MarkerType.ArrowClosed, color },
      };
    });

  for (const [id, owner] of agentOwners) {
    const color = harnessById.get(owner.harnessId)?.color ?? '#888';
    edges.push({
      id: `${owner.key}~>${id}`,
      source: owner.key,
      target: id,
      animated: true,
      style: { stroke: color, opacity: 0.45, strokeWidth: 1, strokeDasharray: '4 3' },
    });
  }

  return { nodes, edges };
}

function agentNodeId(ownerKey: string, agentId: string): string {
  return `agent:${ownerKey}:${agentId}`;
}

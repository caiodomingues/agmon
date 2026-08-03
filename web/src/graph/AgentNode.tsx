import { memo, type CSSProperties } from 'react';
import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import { WrenchIcon, ZapIcon } from 'lucide-react';
import type { ActiveAgent } from '../types';
import { cn } from '@/lib/utils';

export interface AgentNodeData {
  agent: ActiveAgent;
  color: string;
}

/** A subagent of a session: same colour as its parent, but visually lighter. */
export const AgentNode = memo(function AgentNode({ data }: NodeProps<AgentNodeData>): JSX.Element {
  const { agent, color } = data;

  return (
    <div
      className={cn(
        'w-[150px] rounded-full border border-dashed bg-card/70 px-2 py-1',
        'flex items-center gap-1.5 text-[10px]',
      )}
      style={{ borderColor: color, '--harness-color': color } as CSSProperties}
      title={agent.tool ? `${agent.type} · ${agent.tool}` : agent.type}
    >
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <ZapIcon className="size-2.5 shrink-0 text-amber-500" />
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{agent.type}</span>
      {agent.tool && (
        <span className="flex shrink-0 items-center gap-0.5 font-mono" style={{ color }}>
          <WrenchIcon className="size-2.5" />
          {agent.tool}
        </span>
      )}
      <Handle type="source" position={Position.Bottom} className="opacity-0" />
    </div>
  );
});

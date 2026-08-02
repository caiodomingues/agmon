import { memo, type CSSProperties } from 'react';
import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import type { HarnessDef, ProcessNode } from '../types';

export interface HarnessNodeData {
  proc: ProcessNode;
  harness: HarnessDef | undefined;
  selected: boolean;
  isNew: boolean;
}

export const HarnessNode = memo(function HarnessNode({ data }: NodeProps<HarnessNodeData>): JSX.Element {
  const { proc, harness, selected, isNew } = data;
  const classes = [
    'hnode',
    selected ? 'selected' : '',
    proc.endedAt ? 'ended' : '',
    isNew ? 'new' : '',
  ].join(' ');

  return (
    <div className={classes} style={{ '--harness-color': harness?.color ?? '#888' } as CSSProperties}>
      <Handle type="target" position={Position.Top} style={{ opacity: 0 }} />
      <div className="hnode-title">
        {harness?.label ?? proc.harnessId}
        <span
          className={`log-dot ${proc.logId ? '' : 'off'}`}
          title={proc.logId ? 'logs disponíveis (wrapper)' : 'sem logs — iniciado fora do wrapper'}
        />
      </div>
      <div className="hnode-meta">
        <span>PID {proc.pid}</span>
        {proc.cpuPercent != null && <span>{proc.cpuPercent.toFixed(1)}% CPU</span>}
        {proc.memMB != null && <span>{proc.memMB} MB</span>}
        {proc.endedAt && <span>finalizado</span>}
      </div>
      <Handle type="source" position={Position.Bottom} style={{ opacity: 0 }} />
    </div>
  );
});

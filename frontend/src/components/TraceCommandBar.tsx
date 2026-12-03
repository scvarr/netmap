import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { CatalogInventoryDataSource, CatalogInventoryEquipmentItem } from '../topology/catalogInventoryTypes';
import type { ConnectionPointDetails, PhysicalObjectDetailsDataSource } from '../topology/physicalObjectDetailsTypes';
import type { PhysicalObjectL1TraceArtifact, PhysicalObjectL1TraceDataSource, PhysicalObjectL1TraceQuery } from '../topology/physicalObjectL1TraceTypes';
import { TraceOpticalEvidence } from './OpticalEvidence';
import { ExactMemberTracePanel, InterfaceTracePanel } from './ExactMemberTracePanel';
import type { ExactMemberTrace } from '../topology/exactMemberTrace';
import type { TopologyDataSource, TopologyProjectionDocument } from '../topology/types';
import { useI18n } from '../i18n';

interface TraceCommandBarProps {
  catalogInventoryDataSource?: CatalogInventoryDataSource;
  physicalObjectDetailsDataSource?: PhysicalObjectDetailsDataSource;
  traceScopeKey?: string;
  projection?: TopologyProjectionDocument | null;
  projectionSource?: TopologyDataSource;
  onExactEvidence?: (trace: Pick<ExactMemberTrace, 'edges' | 'optical_diagnostics'> | null) => void;
  traceDataSource?: PhysicalObjectL1TraceDataSource;
  traceArtifact: PhysicalObjectL1TraceArtifact | null;
  selectedBranchId: string | null;
  onSelectedBranchId: (branchId: string | null) => void;
  onTraceArtifact: (artifact: PhysicalObjectL1TraceArtifact | null) => void;
}

interface EndpointPortState { objectId: string; ports: ConnectionPointDetails[]; error: string | null; }
const emptyPorts = (): EndpointPortState => ({ objectId: '', ports: [], error: null });
const portLabelOrder = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const warningText = (warning: Record<string, unknown>) => JSON.stringify(warning);
const sortedEquipment = (items: CatalogInventoryEquipmentItem[]) => [...items].sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true, sensitivity: 'base' }));

function PortRefinement({ endpoint, objectId, state, selectedPortId, onSelect }: { endpoint: 'source' | 'destination'; objectId: string; state: EndpointPortState; selectedPortId: string; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const qualifiedName = (port: ConnectionPointDetails) => port.panel_context
    ? `${port.panel_context.panel_name}/${port.panel_context.port_name}` : port.label;
  const counts = new Map<string, number>();
  for (const port of state.ports) counts.set(qualifiedName(port), (counts.get(qualifiedName(port)) ?? 0) + 1);
  const portName = (port: ConnectionPointDetails) => {
    const context = port.panel_context;
    return context && counts.get(qualifiedName(port))! > 1 && (context.bay_name || context.module_name)
      ? [context.panel_name, context.bay_name, context.module_name, context.port_name].filter(Boolean).join('/')
      : qualifiedName(port);
  };
  const ports = [...state.ports].sort((left, right) =>
    portLabelOrder.compare(left.panel_context?.panel_name ?? '', right.panel_context?.panel_name ?? '')
    || portLabelOrder.compare(left.panel_context?.port_name ?? left.label, right.panel_context?.port_name ?? right.label)
    || portLabelOrder.compare(portName(left), portName(right))
    || left.connection_point_ref.entity_id.localeCompare(right.connection_point_ref.entity_id, 'en'));
  const label = t(endpoint === 'source' ? 'trace.sourcePort' : 'trace.destinationPort');
  return <label>{label}<select aria-label={label} value={selectedPortId} onChange={(event) => onSelect(event.target.value)} disabled={!objectId || state.objectId !== objectId}><option value="">{t('trace.anyPort')}</option>{ports.map((port) => <option key={port.connection_point_ref.entity_id} value={port.connection_point_ref.entity_id}>{portName(port)}</option>)}</select>{state.error && <small className="trace-command__refinement-error">{t('trace.portLoadFailed', { error: state.error })}</small>}</label>;
}

export function TraceCommandBar({ catalogInventoryDataSource, physicalObjectDetailsDataSource, traceScopeKey, projection, projectionSource, onExactEvidence, traceDataSource, traceArtifact, selectedBranchId, onSelectedBranchId, onTraceArtifact }: TraceCommandBarProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'object' | 'member' | 'group' | 'interface'>('object');
  const objectRequest = useRef(0);
  const [expanded, setExpanded] = useState(false);
  const inventoryScope = useMemo(() => ({ source: catalogInventoryDataSource, traceScopeKey }), [catalogInventoryDataSource, traceScopeKey]);
  const [inventory, setInventory] = useState<{ scope: typeof inventoryScope; equipment: CatalogInventoryEquipmentItem[] } | null>(null);
  const equipment = inventory?.scope === inventoryScope ? inventory.equipment : null;
  const [inventoryFailed, setInventoryFailed] = useState(false);
  const [inventoryRetry, setInventoryRetry] = useState(0);
  const [sourceId, setSourceId] = useState(''); const [destinationId, setDestinationId] = useState('');
  const [sourcePortId, setSourcePortId] = useState(''); const [destinationPortId, setDestinationPortId] = useState('');
  const [sourcePorts, setSourcePorts] = useState<EndpointPortState>(emptyPorts); const [destinationPorts, setDestinationPorts] = useState<EndpointPortState>(emptyPorts);
  const [message, setMessage] = useState<string | null>(null); const [loading, setLoading] = useState(false);

  useLayoutEffect(() => {
    setLoading(false);
    setMessage(null);
    return () => { objectRequest.current += 1; };
  }, [traceScopeKey]);

  useEffect(() => {
    if (!expanded || equipment || !inventoryScope.source) return;
    const controller = new AbortController();
    setInventoryFailed(false);
    void inventoryScope.source.loadCatalogInventory(controller.signal).then((document) => {
      if (!controller.signal.aborted) setInventory({ scope: inventoryScope, equipment: sortedEquipment(document.equipment) });
    }, () => {
      if (!controller.signal.aborted) setInventoryFailed(true);
    });
    return () => controller.abort();
  }, [expanded, equipment, inventoryScope, inventoryRetry]);
  useEffect(() => { if (!sourceId || !physicalObjectDetailsDataSource) { setSourcePorts(emptyPorts()); return; } let active = true; setSourcePorts({ objectId: sourceId, ports: [], error: null }); void physicalObjectDetailsDataSource.loadPhysicalObjectDetails(sourceId).then((document) => active && setSourcePorts({ objectId: sourceId, ports: document.connection_points, error: null }), (reason) => active && setSourcePorts({ objectId: sourceId, ports: [], error: reason instanceof Error ? reason.message : t('canvas.layoutFailed') })); return () => { active = false; }; }, [physicalObjectDetailsDataSource, sourceId, t]);
  useEffect(() => { if (!destinationId || !physicalObjectDetailsDataSource) { setDestinationPorts(emptyPorts()); return; } let active = true; setDestinationPorts({ objectId: destinationId, ports: [], error: null }); void physicalObjectDetailsDataSource.loadPhysicalObjectDetails(destinationId).then((document) => active && setDestinationPorts({ objectId: destinationId, ports: document.connection_points, error: null }), (reason) => active && setDestinationPorts({ objectId: destinationId, ports: [], error: reason instanceof Error ? reason.message : t('canvas.layoutFailed') })); return () => { active = false; }; }, [destinationId, physicalObjectDetailsDataSource, t]);
  const clearObject = () => {
    objectRequest.current += 1;
    setLoading(false);
    setMessage(null);
    onTraceArtifact(null);
    onSelectedBranchId(null);
  };
  const selectSource = (id: string) => { clearObject(); setSourceId(id); setSourcePortId(''); };
  const selectDestination = (id: string) => { clearObject(); setDestinationId(id); setDestinationPortId(''); };
  const submit = async (event: FormEvent) => { event.preventDefault(); setMessage(null); if (!traceDataSource) { setMessage(t('trace.datasourceUnavailable')); return; } if (!sourceId || !destinationId) { setMessage(t('trace.selectEndpoints')); return; } const query: PhysicalObjectL1TraceQuery = { from_physical_object_id: sourceId, to_physical_object_id: destinationId, ...(sourcePortId ? { from_connection_point_id: sourcePortId } : {}), ...(destinationPortId ? { to_connection_point_id: destinationPortId } : {}) }; const request = ++objectRequest.current; setLoading(true); onTraceArtifact(null); onSelectedBranchId(null); try { const artifact = await traceDataSource.tracePhysicalObjectsL1(query); if (request !== objectRequest.current) return; onTraceArtifact(artifact); onSelectedBranchId(artifact.branches[0]?.branch_id ?? artifact.cycles[0]?.cycle_id ?? null); } catch (reason) { if (request === objectRequest.current) setMessage(reason instanceof Error ? reason.message : t('trace.failed')); } finally { if (request === objectRequest.current) setLoading(false); } };
  const branch = traceArtifact?.branches.find(item => item.branch_id === selectedBranchId);
  const cycle = traceArtifact?.cycles.find(item => item.cycle_id === selectedBranchId);
  const evidencePicker = traceArtifact && <>
    {traceArtifact.verdict === 'REACHABLE' && <span>{t('trace.alternatives', { count: traceArtifact.branches.length })}</span>}
    {traceArtifact.branches.length + traceArtifact.cycles.length > 0 && <label>{t('trace.showAlternative')}
      <select aria-label={t('trace.showAlternative')} value={selectedBranchId ?? ''} onChange={event => onSelectedBranchId(event.target.value)}>
        {traceArtifact.branches.map((item, index) => <option key={item.branch_id} value={item.branch_id}>
          {t('trace.alternative', { index: index + 1 })}
        </option>)}
        {traceArtifact.cycles.map((item, index) => <option key={item.cycle_id} value={item.cycle_id}>
          {t('optical.cycle', { index: index + 1 })}
        </option>)}
      </select>
    </label>}
    {cycle && <p>{t('trace.cycles', { cycles: cycle.cycle_id })}</p>}
    <TraceOpticalEvidence value={(branch ?? cycle)?.optical_diagnostic}
      equipment={equipment} details={physicalObjectDetailsDataSource} projection={projection} projectionSource={projectionSource} />
  </>;
  if (!expanded) return <button type="button" className="trace-command__open" aria-expanded="false" onClick={() => setExpanded(true)}>{t('trace.open')}</button>;
  return <section className="trace-command trace-command--docked" aria-label={t('trace.label')} onPointerDown={(event) => event.stopPropagation()}><header className="trace-command__header"><strong>{t('trace.open')}</strong><button type="button" className="trace-command__collapse" aria-expanded="true" onClick={() => {
    objectRequest.current += 1;
    setLoading(false);
    onExactEvidence?.(null);
    setExpanded(false);
  }}>{t('trace.collapse')}</button></header>
  {!equipment && (inventoryFailed
    ? <p role="alert">{t('trace.inventoryLoadFailed')} <button type="button" onClick={() => setInventoryRetry(retry => retry + 1)}>{t('action.retry')}</button></p>
    : catalogInventoryDataSource
      ? <p role="status">{t('insert.loading')}</p>
      : <p role="alert">{t('trace.datasourceUnavailable')}</p>)}
  {physicalObjectDetailsDataSource && onExactEvidence && <label className="trace-command__mode">
    {t('trace.mode')}
    <select aria-label={t('trace.mode')} value={mode} onChange={event => {
      clearObject();
      onExactEvidence(null);
      setMode(event.target.value as typeof mode);
    }}>
      <option value="object">{t('trace.objectMode')}</option>
      <option value="interface">{t('trace.interfaceMode')}</option>
      <option value="member">{t('trace.memberMode')}</option>
      <option value="group">{t('trace.groupMode')}</option>
    </select>
  </label>}
  {mode !== 'object' && physicalObjectDetailsDataSource && onExactEvidence
    ? mode === 'interface'
      ? <InterfaceTracePanel projection={projection} projectionSource={projectionSource} key={traceScopeKey} equipment={equipment} details={physicalObjectDetailsDataSource} onEvidence={onExactEvidence} />
      : <ExactMemberTracePanel key={`${traceScopeKey}/${mode}`} group={mode === 'group'} equipment={equipment}
        details={physicalObjectDetailsDataSource} projection={projection} projectionSource={projectionSource}
        onEvidence={onExactEvidence} />
    : <><form onSubmit={(event) => void submit(event)}><label>{t('trace.source')}<select aria-label={t('trace.source')} value={sourceId} onChange={(event) => selectSource(event.target.value)} disabled={loading || !equipment}><option value="">{t('trace.selectObject')}</option>{(equipment ?? []).map((item) => <option key={item.physical_object_ref.entity_id} value={item.physical_object_ref.entity_id}>{item.label}</option>)}</select></label><PortRefinement endpoint="source" objectId={sourceId} state={sourcePorts} selectedPortId={sourcePortId} onSelect={id => { clearObject(); setSourcePortId(id); }} /><label>{t('trace.destination')}<select aria-label={t('trace.destination')} value={destinationId} onChange={(event) => selectDestination(event.target.value)} disabled={loading || !equipment}><option value="">{t('trace.selectObject')}</option>{(equipment ?? []).map((item) => <option key={item.physical_object_ref.entity_id} value={item.physical_object_ref.entity_id}>{item.label}</option>)}</select></label><PortRefinement endpoint="destination" objectId={destinationId} state={destinationPorts} selectedPortId={destinationPortId} onSelect={id => { clearObject(); setDestinationPortId(id); }} /><span className="trace-command__level">{t('trace.level')}</span><button type="submit" disabled={loading || !equipment}>{t('trace.run')}</button></form>{message && <p className="trace-command__message" role="alert">{message}</p>}{traceArtifact && <div className={`trace-result trace-result--${traceArtifact.verdict.toLowerCase()}`} aria-label={t('trace.result')}><strong>{traceArtifact.verdict === 'REACHABLE' ? t('trace.reachable') : t('trace.unknown')}</strong>{evidencePicker}{traceArtifact.gaps.length > 0 && <p>{t('trace.gaps', { gaps: traceArtifact.gaps.map((gap) => gap.code).join(', ') })}</p>}{traceArtifact.warnings.length > 0 && <p>{t('trace.warnings', { warnings: traceArtifact.warnings.map(warningText).join('; ') })}</p>}<button type="button" className="trace-result__clear" onClick={() => { onTraceArtifact(null); onSelectedBranchId(null); }}>{t('trace.clear')}</button></div>}</>}{mode !== 'object' && !equipment && message && <p className="trace-command__message" role="alert">{message}</p>}</section>;
}

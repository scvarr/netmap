import { act, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react'; import userEvent from '@testing-library/user-event'; import { afterEach, describe, expect, it, vi } from 'vitest';
import { TraceCommandBar } from './TraceCommandBar';
import type { PhysicalObjectL1TraceArtifact, PhysicalObjectL1TraceQuery } from '../topology/physicalObjectL1TraceTypes';
const one = '00000000-0000-0000-0000-000000000001'; const two = '00000000-0000-0000-0000-000000000002'; const three = '00000000-0000-0000-0000-000000000003';
const sourcePort = '00000000-0000-0000-0000-000000000101'; const targetPort = '00000000-0000-0000-0000-000000000102';
const inventory = { schema_version: '1.0' as const, equipment: [one, two, three].map((id, index) => ({ physical_object_ref: { ref_type: 'CANONICAL_FACT' as const, entity_type: 'Cable', entity_id: id }, label: `PC${index + 1}`, map_memberships: [] })), cables: [], gaps: [], warnings: [] };
const details = (id: string, ports: Array<[string, string]>) => ({ schema_version: '1.0' as const, physical_object: { source_ref: { ref_type: 'CANONICAL_FACT' as const, entity_type: 'Cable', entity_id: id }, label: id }, connection_points: ports.map(([portId, label]) => ({ connection_point_ref: { ref_type: 'CANONICAL_FACT' as const, entity_type: 'ConnectionPoint', entity_id: portId }, label, cardinality: 1, incident_connection_count: 0, direct_interface_binding_count: 0, source_refs: [] })), owned_interface_count: 0, gaps: [], warnings: [] });
const artifact = (): PhysicalObjectL1TraceArtifact => ({ schema_version: 1, query: { from_physical_object_id: one, to_physical_object_id: two }, verdict: 'REACHABLE', source_candidates: [], target_candidates: [], branches: [{ branch_id: 'a', source: { point_id: 'p1', member_index: 1 }, target: { point_id: 'p2', member_index: 1 }, edge_ids: [], evidence_refs: [] }], cycles: [], nodes: [], edges: [], evidence_refs: [], gaps: [], warnings: [] });
type Trace = ReturnType<typeof vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>>;
const Harness = ({ trace, loadDetails }: { trace: Trace; loadDetails?: any }) => { const [current, setCurrent] = useState<PhysicalObjectL1TraceArtifact | null>(null); const [selected, setSelected] = useState<string | null>(null); return <TraceCommandBar catalogInventoryDataSource={{ loadCatalogInventory: vi.fn().mockResolvedValue(inventory) }} physicalObjectDetailsDataSource={loadDetails ? { loadPhysicalObjectDetails: loadDetails } : undefined} traceDataSource={{ tracePhysicalObjectsL1: trace.mockResolvedValue(artifact()) }} traceArtifact={current} selectedBranchId={selected} onSelectedBranchId={setSelected} onTraceArtifact={setCurrent} />; };
const openTrace = async () => { await userEvent.click(screen.getByRole('button', { name: 'Трассировка' })); };
const chooseObjects = async () => { await openTrace(); await userEvent.selectOptions(await screen.findByLabelText('Откуда'), one); await userEvent.selectOptions(screen.getByLabelText('Куда'), two); };
const run = async () => { await userEvent.click(screen.getByRole('button', { name: 'Трассировать' })); };
describe('TraceCommandBar exact ConnectionPoint refinement', () => {
  it('is collapsed by default and expands into the bottom-docked panel', async () => { const trace = vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>(); render(<Harness trace={trace} />); const open = screen.getByRole('button', { name: 'Трассировка' }); expect(open).toHaveAttribute('aria-expanded', 'false'); expect(screen.queryByLabelText('Откуда')).not.toBeInTheDocument(); await userEvent.click(open); expect(screen.getByLabelText('Трассировка сети L1')).toHaveClass('trace-command--docked'); expect(screen.getByLabelText('Откуда')).toBeInTheDocument(); });
  it('collapses without losing selections and restores the full controls', async () => { const trace = vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>(); render(<Harness trace={trace} />); await chooseObjects(); await userEvent.click(screen.getByRole('button', { name: 'Свернуть' })); expect(screen.queryByLabelText('Откуда')).not.toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Трассировка' })).toBeInTheDocument(); await openTrace(); expect(screen.getByLabelText('Откуда')).toHaveValue(one); expect(screen.getByLabelText('Куда')).toHaveValue(two); });
  it('sends only PhysicalObject IDs for default Любой порт and has no NetworkInterface/member_index control', async () => { const trace = vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>(); render(<Harness trace={trace} loadDetails={vi.fn().mockResolvedValue(details(one, [[sourcePort, 'A1']]))} />); await chooseObjects(); await run(); await waitFor(() => expect(trace).toHaveBeenCalledWith({ from_physical_object_id: one, to_physical_object_id: two })); expect(screen.queryByText(/NetworkInterface|member_index/i)).not.toBeInTheDocument(); });
  it('sends optional exact source and destination ConnectionPoint IDs', async () => { const trace = vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>(); const loadDetails = vi.fn((id: string) => Promise.resolve(details(id, id === one ? [[sourcePort, 'Source Port']] : [[targetPort, 'Target Port']]))); render(<Harness trace={trace} loadDetails={loadDetails} />); await chooseObjects(); await userEvent.selectOptions(await screen.findByLabelText('Порт источника'), sourcePort); await userEvent.selectOptions(await screen.findByLabelText('Порт назначения'), targetPort); await run(); expect(trace).toHaveBeenCalledWith({ from_physical_object_id: one, to_physical_object_id: two, from_connection_point_id: sourcePort, to_connection_point_id: targetPort }); });
  it('clears a stale exact port immediately when its PhysicalObject changes', async () => { const trace = vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>(); const loadDetails = vi.fn((id: string) => Promise.resolve(details(id, [[id === one ? sourcePort : targetPort, 'Port']]))); render(<Harness trace={trace} loadDetails={loadDetails} />); await chooseObjects(); await userEvent.selectOptions(await screen.findByLabelText('Порт источника'), sourcePort); await userEvent.selectOptions(screen.getByLabelText('Откуда'), three); expect(screen.getByLabelText('Порт источника')).toHaveValue(''); });
  it('ignores stale details responses for a replaced endpoint', async () => { let resolveOne!: (value: ReturnType<typeof details>) => void; const first = new Promise<ReturnType<typeof details>>((resolve) => { resolveOne = resolve; }); const trace = vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>(); const loadDetails = vi.fn((id: string) => id === one ? first : Promise.resolve(details(id, [[targetPort, 'Current Port']]))); render(<Harness trace={trace} loadDetails={loadDetails} />); await openTrace(); await userEvent.selectOptions(await screen.findByLabelText('Откуда'), one); await userEvent.selectOptions(screen.getByLabelText('Откуда'), three); await screen.findByRole('option', { name: 'Current Port' }); resolveOne(details(one, [[sourcePort, 'Stale Port']])); await waitFor(() => expect(screen.queryByRole('option', { name: 'Stale Port' })).not.toBeInTheDocument()); });
  it('allows unconstrained tracing after port details fail and changing a port alone never traces', async () => { const trace = vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>(); const loadDetails = vi.fn((id: string) => id === one ? Promise.reject(new Error('offline')) : Promise.resolve(details(id, [[targetPort, 'Free port']]))); render(<Harness trace={trace} loadDetails={loadDetails} />); await chooseObjects(); expect(await screen.findByText(/Не удалось загрузить порты: offline/)).toBeInTheDocument(); await userEvent.selectOptions(await screen.findByLabelText('Порт назначения'), targetPort); expect(trace).not.toHaveBeenCalled(); await run(); expect(trace).toHaveBeenCalledWith({ from_physical_object_id: one, to_physical_object_id: two, to_connection_point_id: targetPort }); });
});


describe('L1 trace port natural ordering', () => {
  it.each([false, true])('keeps Any port first and duplicate endpoints deterministic (reversed input: %s)', async (reverse) => {
    const ports: Array<[string, string]> = [
      ['p11', '11'], ['p2b', '2'], ['p10', '10'], ['p3', '3'], ['p1', '1'], ['p2a', '2'],
      ['eth10', 'eth1/10'], ['eth2', 'eth1/2'],
    ];
    if (reverse) ports.reverse();
    const trace = vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>();
    render(<Harness trace={trace} loadDetails={vi.fn((id: string) => Promise.resolve(details(id, ports)))} />);
    await chooseObjects();
    for (const label of ['Порт источника', 'Порт назначения']) {
      const select = screen.getByLabelText(label);
      await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(9));
      const options = within(select).getAllByRole('option') as HTMLOptionElement[];
      expect(options.map((option) => option.textContent)).toEqual(['Любой порт', '1', '2', '2', '3', '10', '11', 'eth1/2', 'eth1/10']);
      expect(options.map((option) => option.value)).toEqual(['', 'p1', 'p2a', 'p2b', 'p3', 'p10', 'p11', 'eth2', 'eth10']);
    }
    await userEvent.selectOptions(screen.getByLabelText('Порт источника'), 'p2b');
    await userEvent.selectOptions(screen.getByLabelText('Порт назначения'), 'p2a');
    expect(trace).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Свернуть' }));
    await openTrace();
    expect(screen.getByLabelText('Порт источника')).toHaveValue('p2b');
    expect(screen.getByLabelText('Порт назначения')).toHaveValue('p2a');
    await run();
    expect(trace).toHaveBeenCalledWith({ from_physical_object_id: one, to_physical_object_id: two, from_connection_point_id: 'p2b', to_connection_point_id: 'p2a' });
  });
});


it.each([false, true])('qualifies both selectors from panel context and preserves exact IDs (reverse: %s)', async (reverse) => {
  const entries = [
    ['rear10', 'REAR', '10'], ['front10', 'FRONT', '10'], ['front2b', 'FRONT', '2'],
    ['front1', 'FRONT', '1'], ['rear1', 'REAR', '1'], ['front2a', 'FRONT', '2'],
    ['module2', 'FRONT', '1', 'Bay 2', 'NIC'], ['module1', 'FRONT', '1', 'Bay 1', 'NIC'],
  ];
  if (reverse) entries.reverse();
  const trace = vi.fn<(query: PhysicalObjectL1TraceQuery) => Promise<PhysicalObjectL1TraceArtifact>>();
  const loadDetails = vi.fn((id: string) => {
    const document = details(id, entries.map(([key]) => [key, 'unqualified']));
    return Promise.resolve({ ...document, connection_points: [
      ...document.connection_points.map((port, index) => ({ ...port, panel_context: { panel_key: String(index),
        panel_name: entries[index][1], port_name: entries[index][2], bay_name: entries[index][3], module_name: entries[index][4],
      } })), ...details(id, [['loose', 'Loose 7']]).connection_points,
    ] });
  });
  render(<Harness trace={trace} loadDetails={loadDetails} />);
  await chooseObjects();
  for (const label of ['Порт источника', 'Порт назначения']) {
    const select = screen.getByLabelText(label);
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(10));
    const options = within(select).getAllByRole('option') as HTMLOptionElement[];
    expect(options.map((option) => option.textContent)).toEqual([
      'Любой порт', 'Loose 7', 'FRONT/1', 'FRONT/Bay 1/NIC/1', 'FRONT/Bay 2/NIC/1',
      'FRONT/2', 'FRONT/2', 'FRONT/10', 'REAR/1', 'REAR/10',
    ]);
    expect(options.filter((option) => option.textContent === 'FRONT/2').map((option) => option.value)).toEqual(['front2a', 'front2b']);
  }
  await userEvent.selectOptions(screen.getByLabelText('Порт источника'), 'module2');
  await userEvent.selectOptions(screen.getByLabelText('Порт назначения'), 'rear1');
  await run();
  expect(trace).toHaveBeenCalledWith({ from_physical_object_id: one, to_physical_object_id: two, from_connection_point_id: 'module2', to_connection_point_id: 'rear1' });
});


afterEach(() => vi.unstubAllGlobals());

it('loads the catalog on demand, ignores a superseded request, and retries on failure', async () => {
  let finishOld!: (document: typeof inventory) => void;
  const loadCatalogInventory = vi.fn()
    .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(inventory);
  const source = { loadCatalogInventory };
  const bar = (scope: string) => <TraceCommandBar catalogInventoryDataSource={source}
    traceScopeKey={scope} traceArtifact={null} selectedBranchId={null}
    onSelectedBranchId={() => {}} onTraceArtifact={() => {}} />;
  const view = render(bar('A'));
  expect(loadCatalogInventory).not.toHaveBeenCalled();
  await openTrace();
  expect(screen.getByRole('status')).toHaveTextContent('Загружаем оборудование');
  const firstSignal: AbortSignal = loadCatalogInventory.mock.calls[0][0];
  view.rerender(bar('B'));
  expect(firstSignal.aborted).toBe(true);
  await screen.findByRole('alert');
  await act(async () => finishOld(inventory));
  expect(screen.queryByRole('option', { name: 'PC3' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await within(screen.getByLabelText('Откуда')).findByRole('option', { name: 'PC3' });
  await userEvent.click(screen.getByRole('button', { name: 'Свернуть' }));
  await openTrace();
  expect(loadCatalogInventory).toHaveBeenCalledTimes(3);
});

it.each(['member', 'group', 'interface'] as const)(
  'drops a late %s response after a topology revision', async mode => {
    const user = userEvent.setup();
    const inventorySource = { loadCatalogInventory: vi.fn().mockResolvedValue(inventory) };
    const objectDetails = {
      loadPhysicalObjectDetails: vi.fn(async (id: string) => {
        const doc = details(id, [[id === one ? sourcePort : targetPort, 'MPO']]);
        return {
          ...doc,
          connection_points: doc.connection_points.map(point => ({
            ...point,
            direct_interface_bindings: [{
              interface_ref: { ref_type: 'CANONICAL_FACT', entity_type: 'NetworkInterface', entity_id: id + '-interface' },
              label: 'MPO', evidence_refs: [],
            }],
          })),
        };
      }),
    };
    const onExactEvidence = vi.fn();
    let complete!: (response: Response) => void;
    const fetch = vi.fn(() => new Promise<Response>(resolve => { complete = resolve; }));
    vi.stubGlobal('fetch', fetch);
    const bar = (traceScopeKey: string) => <TraceCommandBar catalogInventoryDataSource={inventorySource}
      physicalObjectDetailsDataSource={objectDetails} traceScopeKey={traceScopeKey}
      onExactEvidence={onExactEvidence} traceArtifact={null} selectedBranchId={null}
      onSelectedBranchId={() => {}} onTraceArtifact={() => {}} />;
    const view = render(bar('before'));
    await openTrace();
    await user.selectOptions(screen.getByLabelText('Режим трассировки'), mode);
    await user.selectOptions(screen.getByLabelText('Откуда'), one);
    await user.selectOptions(screen.getByLabelText('Куда'), two);
    const from = { point_id: sourcePort, member_index: 1 };
    const to = { point_id: targetPort, member_index: 1 };
    const trace = { schema_version: 1, verdict: 'REACHABLE', query: { from, to }, nodes: [], edges: [], terminations: [] };
    let response: unknown = trace;
    if (mode === 'interface') {
      await user.selectOptions(screen.getByLabelText('Интерфейс источника'), one + '-interface');
      await user.selectOptions(screen.getByLabelText('Интерфейс назначения'), two + '-interface');
      response = {
        ...trace, query: { from_interface_id: one + '-interface', to_interface_id: two + '-interface' },
        branches: [{ branch_id: 'branch', source_candidate_id: 'from', target_candidate_id: 'to', edge_ids: [], evidence_refs: [] }],
        gaps: [], warnings: [],
      };
    } else {
      await user.selectOptions(screen.getByLabelText('Канал источника'), sourcePort + ':1');
      await user.selectOptions(screen.getByLabelText('Канал назначения'), targetPort + ':1');
      if (mode === 'group') {
        await user.click(screen.getByRole('button', { name: 'Добавить пару' }));
        response = { completeness: 'COMPLETE', results: [trace] };
      }
    }
    await user.click(screen.getByRole('button', { name: mode === 'group' ? 'Проверить группу' : 'Трассировать' }));
    expect(fetch).toHaveBeenCalledOnce();
    view.rerender(bar('after'));
    await act(async () => complete(new Response(JSON.stringify(response))));
    expect(screen.queryByRole('region', { name: 'Результат трассировки L1' })).not.toBeInTheDocument();
    expect(onExactEvidence.mock.calls.every(([evidence]) => evidence === null)).toBe(true);
    expect(screen.getByLabelText('Откуда')).toHaveValue('');
  },
);

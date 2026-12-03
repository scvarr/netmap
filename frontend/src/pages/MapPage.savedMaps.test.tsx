import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { MapPage } from './MapPage';
import { SavedMapApiError } from '../topology/apiSavedMapDataSource';
import { createMapPageHarness } from './MapPage.testHarness';
import type { SavedMapDataSource } from '../topology/savedMapTypes';
import type { TopologyDataSource, TopologyProjectionDocument } from '../topology/types';

vi.mock('../components/TopologyCanvas', () => ({ TopologyCanvas: (props: any) => { useEffect(() => { props.onViewportCenterReady?.(() => ({ x: 123, y: 456 })); }, [props.onViewportCenterReady]); return <div data-testid="canvas" data-layer={props.document.layer} data-trace-owns-faces={String(props.traceOwnsFaces)} data-configured-face={props.faceViews?.objectFaces.get(PP)?.face} data-scene={props.sceneKey} data-focus={props.focusPhysicalObjectId ?? ''} data-position={JSON.stringify(props.positionOverrides)} data-display-widths={JSON.stringify(props.displayWidthOverrides)} data-locked={JSON.stringify([...props.lockedNodeIds ?? []])} data-location-frames={JSON.stringify(props.locationFrameInput ?? null)}>{!props.annotationMode && props.document.nodes.map((node: any) => <button key={node.id} onClick={() => props.onSelectionChange({ type: 'node', item: node })}>{node.label}</button>)}{props.locationFrameInput && <button onClick={() => props.locationFrameInput.onConfigure('room')}>configure room</button>}<button onClick={() => props.onSelectionChange(null)}>clear selection</button><button onClick={() => props.onPhysicalNodeDragStop?.(PP, { x: 77, y: 88 })}>drag</button><button onClick={() => props.onBlueprintDisplayResize?.(PP, 320)}>resize</button><button onClick={() => props.onPhysicalPaneContextMenu?.({ x: 12, y: 34 }, { x: 120, y: 340 })}>pane context</button></div>; } }));
vi.mock('../components/TraceCommandBar', () => ({ TraceCommandBar: (props: any) => (
  <div data-testid="trace-logical" data-branch={props.selectedBranchId ?? ''} data-artifact={props.traceArtifact?.verdict ?? ''}>
    {props.logicalDocument?.nodes.map((node: any) => node.label).join(',')}
    <button onClick={() => props.onTraceArtifact({ verdict: 'REACHABLE', nodes: [], edges: [], branches: [{ branch_id: 'branch-a', edge_ids: [], evidence_refs: [] }] })}>reachable</button>
    <button onClick={() => props.onTraceArtifact({ verdict: 'UNKNOWN', branches: [] })}>unknown trace</button>
    <button onClick={() => props.onSelectedBranchId(null)}>clear branch</button>
    <button onClick={() => props.onSelectedBranchId('stale-branch')}>select stale branch</button>
    <button onClick={() => props.onTraceArtifact(null)}>clear trace</button>
  </div>
) }));
vi.mock('../components/QuickInspector', () => ({ QuickInspector: (props: any) => props.selection ? <div data-testid="inspector" data-selected={props.selection.item.label}><button onClick={() => props.onRemoveFromMap?.(PP)}>remove</button><button onClick={() => props.onDeletePhysicalObject?.(PP)}>delete</button></div> : null }));
const renderMapPage = createMapPageHarness(MapPage);

const PP = '00000000-0000-4000-8000-000000000001'; const SW = '00000000-0000-4000-8000-000000000002'; const PC = '00000000-0000-4000-8000-000000000003'; const A = '00000000-0000-4000-8000-000000000010'; const B = '00000000-0000-4000-8000-000000000011';
const node = (id: string, label: string, attributes: Record<string, unknown> = {}) => ({ id: `node-${id}`, kind: 'PHYSICAL_OBJECT', label, source_refs: [{ ref_type: 'CANONICAL_FACT', entity_type: 'PhysicalObject', entity_id: id }], attributes });
const blueprintPresentation = (slots: Array<{ x: number; y: number }> = [{ x: .5, y: .5 }]) => ({ blueprint_presentation: { body: { kind: 'RECTANGLE', width: 100, height: 100 }, panels: [{ panel_key: 'panel-1', panel_number: 1, display_name: 'Панель 1', x: 0, y: 0, width: 100, height: 100 }], slots: slots.map((rendered_position) => ({ panel_key: 'panel-1', rendered_position, panel_local_position: rendered_position })) } });
const physical = (...ids: string[]): TopologyProjectionDocument => ({ schema_version: '1.0', layer: 'L1', detail_level: 'PHYSICAL_OBJECT', nodes: ids.map((id) => node(id, id === PP ? 'PP1' : id === SW ? 'SW1' : 'PC1')), edges: [], gaps: [], warnings: [] });
const logical: TopologyProjectionDocument = { schema_version: '1.0', layer: 'L2', detail_level: 'DEVICE', nodes: [node(PP, 'PP1'), node(PC, 'PC1')], edges: [], gaps: [], warnings: [] };
const scopedProjection = (request: any) => Promise.resolve(request.layer === 'L2' ? logical : physical(...request.scope.include_entities.map((ref: any) => ref.entity_id)));
const saved = (id: string, placements: Array<[string, number, number, number?, number?]>) => { const variantId = `variant-${id}`; return { map_ref: { entity_type: 'SavedMap' as const, entity_id: id }, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: variantId }, variants: [{ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: variantId }, name: 'Основной' }], name: id === A ? 'A' : 'B', created_at: 'x', updated_at: 'x', placements: placements.map(([objectId, x, y, logicalX, logicalY]) => ({ physical_object_ref: { ref_type: 'CANONICAL_FACT', entity_type: 'PhysicalObject', entity_id: objectId }, positions: { 'L1/PHYSICAL_OBJECT': { x, y }, ...(logicalX === undefined || logicalY === undefined ? {} : { 'L2/DEVICE': { x: logicalX, y: logicalY } }) } })), text_annotations: [] }; };
const Location = () => <output data-testid="location">{useLocation().search}</output>;
const VariantNavigation = () => { const navigate = useNavigate(); const location = useLocation(); return <><button onClick={() => { const next = new URLSearchParams(location.search); next.set('variant', 'copy'); navigate({ search: next.toString() }); }}>switch variant</button><Location /></>; };
const inventory = { schema_version: '1.0' as const, equipment: [{ physical_object_ref: { ref_type: 'CANONICAL_FACT' as const, entity_type: 'PhysicalObject', entity_id: SW }, label: 'SW17', class: 'switch', map_memberships: [] }, { physical_object_ref: { ref_type: 'CANONICAL_FACT' as const, entity_type: 'PhysicalObject', entity_id: PC }, label: 'Z2', map_memberships: [] }], cables: [{ cable_ref: { ref_type: 'CANONICAL_FACT' as const, entity_type: 'Cable', entity_id: 'cable' }, label: 'Cable', resolution: 'UNRESOLVED' as const, gaps: [], warnings: [] }], gaps: [], warnings: [] };
const renderPage = (source: TopologyDataSource, maps: SavedMapDataSource, entry = `/map?map=${A}&view=physical`, catalog = { loadCatalogInventory: vi.fn().mockResolvedValue(inventory) }) => renderMapPage({ dataSource: source, deviceDetailsDataSource: { loadDeviceDetails: vi.fn() }, savedMapDataSource: maps, catalogInventoryDataSource: catalog, physicalObjectDeleteDataSource: { deletePhysicalObject: vi.fn() } }, entry, <Location />);
const selectToolbarOption = (label: string, option: string) => { fireEvent.click(screen.getByLabelText(label)); fireEvent.click(screen.getByRole('option', { name: option })); };
const openLayout = () => fireEvent.click(screen.getByRole('button', { name: /^Компоновка/ }));

describe('MapPage SavedMap scope', () => {
  it.each(['none', 'cleared-focus', 'visible', 'hidden', 'unavailable'])('preserves only explicit visible selection on variant switch: %s', async (scenario) => {
    const roomRef = { ref_type: 'CANONICAL_FACT' as const, entity_type: 'Location' as const, entity_id: 'room' };
    const base = saved(A, [[PP, 10, 20], [SW, 300, 20]]);
    const primary = { ...base, placements: base.placements.map((placement) => ({ ...placement, location_ref: roomRef })), variants: [...base.variants, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: 'copy' }, name: 'Копия' }] };
    const copy = { ...primary, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: 'copy' }, placements: scenario === 'unavailable' ? primary.placements.slice(1) : primary.placements, location_states: scenario === 'hidden' ? [{ location_ref: roomRef, collapsed: true, visible_direct_elements: [{ entity_type: 'PhysicalObject' as const, entity_id: SW }] }] : [] };
    const loadMap = vi.fn((_: string, variant?: string) => Promise.resolve(variant === 'copy' ? copy : primary));
    renderMapPage({ dataSource: { loadProjection: vi.fn(scopedProjection) }, savedMapDataSource: { listMaps: vi.fn().mockResolvedValue([primary]), loadMap } as unknown as SavedMapDataSource, locationDataSource: { loadLocations: vi.fn().mockResolvedValue([{ location_ref: roomRef, name: 'Room', type: null, parent_location_ref: null }]) } as any }, `/map?map=${A}&view=physical${scenario === 'cleared-focus' ? `&focus=${PP}` : ''}`, <VariantNavigation />);
    await screen.findByRole('button', { name: 'PP1' });
    if (scenario === 'cleared-focus') {
      await screen.findByTestId('inspector');
      fireEvent.click(screen.getByText('clear selection'));
    } else if (scenario !== 'none') fireEvent.click(screen.getByRole('button', { name: 'PP1' }));
    expect(screen.queryByTestId('inspector') !== null).toBe(!['none', 'cleared-focus'].includes(scenario));
    if (scenario === 'cleared-focus' || scenario === 'none') { openLayout(); selectToolbarOption('Текущая компоновка', 'Копия'); }
    else fireEvent.click(screen.getByText('switch variant'));
    await waitFor(() => expect(loadMap).toHaveBeenLastCalledWith(A, 'copy'));
    await waitFor(() => expect(screen.getByTestId('canvas').getAttribute('data-location-frames')).toContain(JSON.stringify(copy.placements)));
    await waitFor(() => {
      if (scenario === 'visible') expect(screen.getByTestId('inspector')).toHaveAttribute('data-selected', 'PP1');
      else expect(screen.queryByTestId('inspector')).not.toBeInTheDocument();
    });
  });
  it('gives face priority only to a confirmed branch of the current trace', async () => {
    const base = saved(A, [[PP, 10, 20], [SW, 300, 20]]);
    const primary = { ...base, variants: base.variants.map(variant => ({ ...variant, default_face: 'FRONT' })) };
    const projection = physical(PP, SW);
    const cableRef = { ref_type: 'CANONICAL_FACT', entity_type: 'Cable', entity_id: 'rear-cable' };
    projection.nodes.push({ id: 'cable:rear-cable', kind: 'CABLE', label: 'Rear Cable', source_refs: [cableRef], attributes: {} });
    projection.edges.push({
      id: 'physical-link', kind: 'L1_PHYSICAL_LINK', aggregate: true, from_node_id: projection.nodes[0].id,
      to_node_id: projection.nodes[1].id, source_refs: [cableRef],
      attributes: { endpoint_pairs: [{
        cable_ref: cableRef, connection_id: 'connection', connection_member_id: 'member',
        from_connection_point_id: 'front-port', from_member_index: 1,
        to_connection_point_id: 'rear-port', to_member_index: 1,
      }] },
    });
    renderMapPage({
      dataSource: { loadProjection: vi.fn().mockResolvedValue(projection) },
      savedMapDataSource: { listMaps: vi.fn().mockResolvedValue([primary]), loadMap: vi.fn().mockResolvedValue(primary) } as unknown as SavedMapDataSource,
      locationDataSource: { loadLocations: vi.fn().mockResolvedValue([]) } as any,
    }, '/map?map=' + A + '&view=physical');

    const canvas = await screen.findByTestId('canvas');
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const priority = (ownsFaces: boolean) => expect(canvas).toHaveAttribute('data-trace-owns-faces', String(ownsFaces));
    click('unknown trace');
    click('Rear Cable');
    expect(screen.getByTestId('inspector')).toHaveAttribute('data-selected', 'Rear Cable');
    priority(false);

    click('reachable');
    priority(true);
    click('clear branch');
    priority(false);
    click('select stale branch');
    priority(false);
    click('reachable');
    priority(true);

    click('clear trace');
    priority(false);
    expect(screen.getByTestId('inspector')).toHaveAttribute('data-selected', 'Rear Cable');
    click('clear selection');
    expect(screen.queryByTestId('inspector')).not.toBeInTheDocument();
    expect(canvas).toHaveAttribute('data-configured-face', 'FRONT');
  });

  it('clears a selected trace branch when changing variant or leaving physical view', async () => {
    const primary = saved(A, [[PP, 10, 20]]);
    const copy = { ...primary, active_variant_ref: { ...primary.active_variant_ref, entity_id: 'copy' } };
    const loadMap = vi.fn((_: string, variant?: string) => Promise.resolve(variant === 'copy' ? copy : primary));
    renderMapPage({ dataSource: { loadProjection: vi.fn(scopedProjection) },
      savedMapDataSource: { listMaps: vi.fn().mockResolvedValue([primary]), loadMap } as unknown as SavedMapDataSource,
    }, '/map?map=' + A + '&view=physical', <VariantNavigation />);
    await screen.findByTestId('canvas');
    const trace = screen.getByTestId('trace-logical');
    fireEvent.click(screen.getByRole('button', { name: 'reachable' }));
    expect(trace).toHaveAttribute('data-branch', 'branch-a');
    fireEvent.click(screen.getByRole('button', { name: 'switch variant' }));
    await waitFor(() => expect(loadMap).toHaveBeenLastCalledWith(A, 'copy'));
    expect(trace).toHaveAttribute('data-artifact', '');
    fireEvent.click(screen.getByRole('button', { name: 'reachable' }));
    fireEvent.click(screen.getByRole('button', { name: '\u041b\u043e\u0433\u0438\u0447\u0435\u0441\u043a\u0430\u044f' }));
    expect(trace).toHaveAttribute('data-branch', '');
  });
  const deletionFixture = () => {
    const primary = saved(A, [[PP, 1, 2]]);
    const customId = 'custom';
    const custom = { ...primary, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId }, variants: [...primary.variants, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId }, name: 'Копия' }] };
    const other = saved(B, [[SW, 5, 6]]);
    const loadMap = vi.fn((id: string, variant?: string) => Promise.resolve(id === B ? other : variant === customId ? custom : primary));
    const maps = { listMaps: vi.fn().mockResolvedValue([custom, other]), loadMap, deletePresentationVariant: vi.fn().mockResolvedValue(undefined) };
    renderPage({ loadProjection: vi.fn(scopedProjection) }, maps as unknown as SavedMapDataSource, `/map?map=${A}&view=physical&variant=${customId}`);
    return { primary, custom, other, maps };
  };
  const confirmDelete = async () => {
    await screen.findByText('PP1'); openLayout();
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Удалить компоновку' })).getByRole('button', { name: 'Удалить' }));
  };

  it('does not reread the deleted layout and updates the URL, catalog and active layout', async () => {
    const { primary, maps } = deletionFixture();
    await screen.findByText('PP1'); maps.loadMap.mockClear();
    await confirmDelete();
    await waitFor(() => expect(screen.getByLabelText('Текущая компоновка')).toHaveValue(primary.active_variant_ref.entity_id));
    expect(maps.loadMap.mock.calls).toEqual([[A, primary.active_variant_ref.entity_id]]);
    expect(screen.getByTestId('location')).toHaveTextContent(`variant=${primary.active_variant_ref.entity_id}`);
    fireEvent.click(screen.getByLabelText('Текущая компоновка'));
    expect(screen.queryByRole('option', { name: 'Копия' })).not.toBeInTheDocument();
  });

  it('shows the structured server refusal and retains the selected layout', async () => {
    const { maps } = deletionFixture();
    maps.deletePresentationVariant.mockRejectedValue(new SavedMapApiError('VALIDATION_ERROR', 'Компоновка недоступна на этой карте', {}));
    await confirmDelete();
    expect(await screen.findByRole('alert')).toHaveTextContent('Компоновка недоступна на этой карте (VALIDATION_ERROR)');
    expect(screen.getByTestId('location')).toHaveTextContent('variant=custom');
  });

  it.each(['success', 'failure'])('ignores stale DELETE %s after changing maps', async (outcome) => {
    const { maps } = deletionFixture();
    let resolve!: () => void; let reject!: (error: Error) => void;
    maps.deletePresentationVariant.mockImplementation(() => new Promise<void>((yes, no) => { resolve = yes; reject = no; }));
    await confirmDelete();
    selectToolbarOption('Карты', 'B'); await screen.findByText('SW1');
    maps.loadMap.mockClear();
    await act(async () => { if (outcome === 'success') resolve(); else reject(new Error('late failure')); });
    expect(screen.getByTestId('location')).toHaveTextContent(`map=${B}`);
    expect(screen.getByTestId('location')).not.toHaveTextContent('variant=');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(maps.loadMap).not.toHaveBeenCalled();
  });

  it.each(['success', 'failure'])('ignores stale primary refresh %s after changing maps', async (outcome) => {
    const { maps, primary, other } = deletionFixture();
    await screen.findByText('PP1');
    let resolve!: (value: typeof primary) => void; let reject!: (error: Error) => void;
    maps.loadMap.mockImplementation((id) => id === B ? Promise.resolve(other) : new Promise((yes, no) => { resolve = yes; reject = no; }));
    await confirmDelete();
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`variant=${primary.active_variant_ref.entity_id}`));
    selectToolbarOption('Карты', 'B'); await screen.findByText('SW1');
    await act(async () => { if (outcome === 'success') resolve(primary); else reject(new Error('late read failure')); });
    expect(screen.getByTestId('location')).toHaveTextContent(`map=${B}`);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-scene', `${B}/physical`);
    expect(maps.deletePresentationVariant).toHaveBeenCalledTimes(1);
  });
  it('keeps the authoritative variant catalog through two creates, switches, a stale read, and deletion', async () => {
    const primaryId = `variant-${A}`;
    const ids = { Основной: primaryId, A: 'variant-copy-a', B: 'variant-copy-b' };
    const initial = saved(A, [[PP, 1, 2]]);
    let names: Array<keyof typeof ids> = ['Основной'];
    let resolveStale!: (value: typeof initial) => void;
    let holdNextRead = false;
    let staleRequested = false;
    const detail = (variantId?: string) => ({ ...initial, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: variantId ?? primaryId }, variants: names.map((name) => ({ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: ids[name] }, name })) });
    const loadMap = vi.fn((_: string, variantId?: string) => {
      if (holdNextRead) { holdNextRead = false; staleRequested = true; return new Promise<typeof initial>((resolve) => { resolveStale = resolve; }); }
      return Promise.resolve(detail(variantId));
    });
    const createPresentationVariant = vi.fn(async (_mapId: string, name: keyof typeof ids) => {
      names = [...names, name];
      return { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: ids[name] }, name };
    });
    const deletePresentationVariant = vi.fn(async (_mapId: string, variantId: string) => { names = names.filter((name) => ids[name] !== variantId); });
    const maps: any = { listMaps: vi.fn().mockResolvedValue([initial]), loadMap, createPresentationVariant, deletePresentationVariant, movePosition: vi.fn().mockRejectedValue(new Error('move failed')) };
    renderPage({ loadProjection: vi.fn(scopedProjection) }, maps);
    await screen.findByText('PP1');
    holdNextRead = true;
    fireEvent.click(screen.getByText('drag'));
    await waitFor(() => expect(staleRequested).toBe(true));
    openLayout();
    const choices = () => { fireEvent.click(screen.getByRole('button', { name: 'Текущая компоновка' })); const items = within(screen.getByRole('listbox', { name: 'Текущая компоновка' })).getAllByRole('option').map((item) => item.textContent); fireEvent.click(screen.getByRole('button', { name: 'Текущая компоновка' })); return items; };
    const createCopy = async (name: 'A' | 'B') => {
      fireEvent.click(screen.getByRole('button', { name: 'Создать копию' }));
      fireEvent.change(screen.getByLabelText('Название новой компоновки'), { target: { value: name } });
      fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
      await waitFor(() => expect(screen.getByLabelText('Текущая компоновка')).toHaveTextContent(name));
    };
    await createCopy('A');
    expect(choices()).toEqual(['Основной', 'A']);
    await createCopy('B');
    expect(choices()).toEqual(['Основной', 'A', 'B']);
    const selectVariant = async (name: keyof typeof ids) => {
      selectToolbarOption('Текущая компоновка', name);
      await waitFor(() => expect(screen.getByLabelText('Текущая компоновка')).toHaveTextContent(name));
      expect(choices()).toEqual(names);
    };
    await selectVariant('Основной');
    await act(async () => { resolveStale(initial); });
    expect(choices()).toEqual(['Основной', 'A', 'B']);
    await selectVariant('A');
    await selectVariant('B');
    await selectVariant('Основной');
    await selectVariant('A');
    await selectVariant('B');
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Удалить компоновку' })).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(screen.getByLabelText('Текущая компоновка')).toHaveTextContent('Основной'));
    expect(choices()).toEqual(['Основной', 'A']);
    expect(createPresentationVariant).toHaveBeenCalledTimes(2);
    expect(createPresentationVariant).toHaveBeenNthCalledWith(1, A, 'A', primaryId);
    expect(createPresentationVariant).toHaveBeenNthCalledWith(2, A, 'B', ids.A);
    expect(deletePresentationVariant).toHaveBeenCalledWith(A, ids.B);
  });
  it('shows a compact Location dialog and saves only selected direct refs while cancellation writes nothing', async () => {
    const roomRef = { ref_type: 'CANONICAL_FACT' as const, entity_type: 'Location' as const, entity_id: 'room' };
    const currentMap = { ...saved(A, [[PP, 10, 20]]), placements: [{ ...saved(A, [[PP, 10, 20]]).placements[0], location_ref: roomRef }] };
    const loadLocationDirectElements = vi.fn().mockResolvedValue([
      { ref: { entity_type: 'PhysicalObject', entity_id: PP }, label: 'PP1' },
      { ref: { entity_type: 'Location', entity_id: 'child' }, label: 'Child' },
    ]);
    const setLocationState = vi.fn().mockResolvedValue(undefined);
    const maps: any = { listMaps: vi.fn().mockResolvedValue([currentMap]), loadMap: vi.fn().mockResolvedValue(currentMap), loadLocationDirectElements, setLocationState };
    const locationDataSource: any = { loadLocations: vi.fn().mockResolvedValue([{ location_ref: roomRef, name: 'Room', type: null, parent_location_ref: null }]) };
    renderMapPage({ dataSource: { loadProjection: vi.fn(scopedProjection) }, savedMapDataSource: maps, locationDataSource }, `/map?map=${A}&view=physical`);
    fireEvent.click(await screen.findByRole('button', { name: 'configure room' }));
    let dialog = screen.getByRole('dialog', { name: 'Настройки: Room' });
    expect(dialog).toHaveClass('map-dialog');
    expect(dialog.querySelector('.map-dialog__surface.map-location-dialog')).toBeInTheDocument();
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Настройки: Room');
    const choices = dialog.querySelector('.map-location-dialog__choices')!;
    expect(choices.closest('.map-dialog__surface')).toBeInTheDocument();
    await within(dialog).findByLabelText('PP1');
    expect(choices.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    expect(setLocationState).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'configure room' }));
    dialog = screen.getByRole('dialog', { name: 'Настройки: Room' });
    await within(dialog).findByLabelText('PP1');
    fireEvent.click(within(dialog).getByText('PP1'));
    fireEvent.click(within(dialog).getByText('Child'));
    expect(within(dialog).getByLabelText('PP1')).toBeChecked();
    expect(within(dialog).getByLabelText(/Child/)).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(setLocationState).toHaveBeenCalledWith(A, `variant-${A}`, 'room', {
      collapsed: false,
      visible_direct_elements: [
        { entity_type: 'PhysicalObject', entity_id: PP },
        { entity_type: 'Location', entity_id: 'child' },
      ],
    }));
  });
  it('loads the Location catalog once and passes current live placement membership only to the physical canvas', async () => {
    const place = { ...saved(A, [[PP, 10, 20]]).placements[0], location_ref: { ref_type: 'CANONICAL_FACT', entity_type: 'Location', entity_id: 'room' } };
    const currentMap = { ...saved(A, []), placements: [place] };
    const maps: any = { listMaps: vi.fn().mockResolvedValue([currentMap]), loadMap: vi.fn().mockResolvedValue(currentMap), createMap: vi.fn() };
    const loadLocations = vi.fn().mockResolvedValue([{ location_ref: place.location_ref, name: 'Room', type: null, parent_location_ref: null }]);
    renderMapPage({ dataSource: { loadProjection: vi.fn(scopedProjection) }, savedMapDataSource: maps, locationDataSource: { loadLocations } as any }, `/map?map=${A}&view=physical`);
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-location-frames', expect.stringContaining('room')));
    expect(loadLocations).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Логическая' }));
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-location-frames', 'null'));
    fireEvent.click(screen.getByRole('button', { name: 'Физическая' }));
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-location-frames', expect.stringContaining('room')));
    expect(loadLocations).toHaveBeenCalledTimes(1);
  });
  it('renders toolbar dropdown values, selects entries, and closes on Escape', async () => {
    const copyId = 'variant-copy';
    const secondId = 'variant-second';
    const base = saved(A, [[PP, 1, 2]]);
    const primary = { ...base, variants: [...base.variants, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: copyId }, name: 'Копия' }, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: secondId }, name: 'Вариант B' }] };
    const copied = { ...primary, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: copyId } };
    const mapB = saved(B, [[SW, 3, 4]]);
    const maps: any = { listMaps: vi.fn().mockResolvedValue([primary, mapB]), loadMap: vi.fn((id: string, variantId?: string) => Promise.resolve(id === B ? mapB : variantId === copyId ? copied : primary)), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() };
    renderPage({ loadProjection: vi.fn(scopedProjection) }, maps);
    await screen.findByText('PP1');
    expect(screen.getByLabelText('Карты')).toHaveTextContent('A');
    expect(screen.getByRole('button', { name: 'Компоновка · Основной' })).toBeInTheDocument();
    openLayout();
    expect(screen.getByLabelText('Текущая компоновка')).toHaveTextContent('Основной');
    fireEvent.click(screen.getByLabelText('Текущая компоновка'));
    const menu = screen.getByRole('listbox', { name: 'Текущая компоновка' });
    expect(within(menu).getAllByRole('option').map((option) => option.textContent)).toEqual(['Основной', 'Копия', 'Вариант B']);
    expect(menu.closest('.map-utility-panel__section')).toBeNull();
    expect(menu.parentElement).toBe(document.body);
    expect(screen.getByRole('option', { name: 'Копия' })).toBeInTheDocument();
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: 'Текущая компоновка' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Текущая компоновка'));
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Компоновка' }));
    expect(screen.queryByRole('listbox', { name: 'Текущая компоновка' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Текущая компоновка'));
    fireEvent.click(screen.getByRole('option', { name: 'Копия' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`variant=${copyId}`));
    fireEvent.click(screen.getByLabelText('Карты'));
    expect(screen.getByRole('option', { name: 'B' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'B' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`map=${B}`));
  });
  it('cancels layout deletion without a write and prevents pending duplicate submit', async () => {
    const primaryId = 'variant-primary'; const customId = 'variant-custom';
    const primary = { ...saved(A, [[PP, 1, 2]]), active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: primaryId }, variants: [{ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: primaryId }, name: 'Основной' }, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId }, name: 'Копия' }] };
    const custom = { ...primary, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId } };
    let resolveDelete!: () => void;
    const deletePresentationVariant = vi.fn(() => new Promise<void>((resolve) => { resolveDelete = resolve; }));
    const maps: any = { listMaps: vi.fn().mockResolvedValue([custom]), loadMap: vi.fn((_: string, variantId?: string) => Promise.resolve(variantId === primaryId ? primary : custom)), createMap: vi.fn(), deletePresentationVariant, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() };
    renderPage({ loadProjection: vi.fn(scopedProjection) }, maps, `/map?map=${A}&view=physical&variant=${customId}`);
    await screen.findByText('PP1');
    openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Удалить компоновку' })).getByRole('button', { name: 'Отмена' }));
    expect(deletePresentationVariant).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    const confirm = within(screen.getByRole('dialog', { name: 'Удалить компоновку' })).getByRole('button', { name: 'Удалить' });
    fireEvent.click(confirm); fireEvent.click(confirm);
    expect(deletePresentationVariant).toHaveBeenCalledTimes(1);
    await act(async () => { resolveDelete(); });
  });
  it('creates a named copy once, then activates it through an authoritative read', async () => { const sourceVariantId = `variant-${A}`; const copiedVariantId = '00000000-0000-4000-8000-000000000099'; const initial = saved(A, [[PP, 100, 200]]); const copied = { ...initial, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: copiedVariantId }, variants: [...initial.variants, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: copiedVariantId }, name: 'Копия' }] }; const createPresentationVariant = vi.fn().mockResolvedValue({ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: copiedVariantId }, name: 'Копия' }); const loadMap = vi.fn((_: string, variant?: string) => Promise.resolve(variant === copiedVariantId ? copied : initial)); const maps: any = { listMaps: vi.fn().mockResolvedValue([initial]), loadMap, createMap: vi.fn(), createPresentationVariant, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn(scopedProjection) }, maps); await screen.findByText('PP1'); openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Создать копию' })); fireEvent.change(screen.getByLabelText('Название новой компоновки'), { target: { value: '  Копия  ' } }); fireEvent.click(screen.getByRole('button', { name: 'Создать' })); await waitFor(() => expect(createPresentationVariant).toHaveBeenCalledWith(A, 'Копия', sourceVariantId)); await waitFor(() => expect(loadMap).toHaveBeenCalledWith(A, copiedVariantId)); expect(createPresentationVariant).toHaveBeenCalledTimes(1); });
  it('retries only the variant read after acknowledged creation', async () => { const sourceVariantId = `variant-${A}`; const copiedVariantId = '00000000-0000-4000-8000-000000000098'; const initial = saved(A, [[PP, 1, 2]]); const copied = { ...initial, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: copiedVariantId }, variants: [...initial.variants, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: copiedVariantId }, name: 'Копия' }] }; let reads = 0; const createPresentationVariant = vi.fn().mockResolvedValue({ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: copiedVariantId }, name: 'Копия' }); const loadMap = vi.fn((_: string, variant?: string) => variant === copiedVariantId && ++reads === 1 ? Promise.reject(new Error('refresh')) : Promise.resolve(variant === copiedVariantId ? copied : initial)); const maps: any = { listMaps: vi.fn().mockResolvedValue([initial]), loadMap, createMap: vi.fn(), createPresentationVariant, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn(scopedProjection) }, maps); await screen.findByText('PP1'); openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Создать копию' })); fireEvent.change(screen.getByLabelText('Название новой компоновки'), { target: { value: 'Копия' } }); fireEvent.click(screen.getByRole('button', { name: 'Создать' })); expect(await screen.findByRole('alert')).toHaveTextContent('Компоновка создана, но карту не удалось обновить.'); fireEvent.click(screen.getByRole('button', { name: 'Повторить обновление' })); await waitFor(() => expect(reads).toBe(2)); expect(createPresentationVariant).toHaveBeenCalledTimes(1); });
  it('does not submit an empty layout-copy name and cancel does not write', async () => { const initial = saved(A, [[PP, 1, 2]]); const createPresentationVariant = vi.fn(); const maps: any = { listMaps: vi.fn().mockResolvedValue([initial]), loadMap: vi.fn().mockResolvedValue(initial), createMap: vi.fn(), createPresentationVariant, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn(scopedProjection) }, maps); await screen.findByText('PP1'); openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Создать копию' })); expect(screen.getByRole('button', { name: 'Создать' })).toBeDisabled(); fireEvent.change(screen.getByLabelText('Название новой компоновки'), { target: { value: '   ' } }); expect(screen.getByRole('button', { name: 'Создать' })).toBeDisabled(); fireEvent.click(screen.getByRole('button', { name: 'Отмена' })); expect(createPresentationVariant).not.toHaveBeenCalled(); });
  it('keeps the copy dialog available after a rejected write without exposing diagnostics', async () => { const initial = saved(A, [[PP, 1, 2]]); const maps: any = { listMaps: vi.fn().mockResolvedValue([initial]), loadMap: vi.fn().mockResolvedValue(initial), createMap: vi.fn(), createPresentationVariant: vi.fn().mockRejectedValue(new Error('raw failure')), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn(scopedProjection) }, maps); await screen.findByText('PP1'); openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Создать копию' })); fireEvent.change(screen.getByLabelText('Название новой компоновки'), { target: { value: 'Копия' } }); fireEvent.click(screen.getByRole('button', { name: 'Создать' })); expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось создать компоновку карты.'); expect(screen.getByLabelText('Название новой компоновки')).toHaveValue('Копия'); expect(screen.queryByText('raw failure')).not.toBeInTheDocument(); });
  it('prevents duplicate pending layout-copy writes', async () => { const initial = saved(A, [[PP, 1, 2]]); let resolveCopy!: (value: any) => void; const createPresentationVariant = vi.fn(() => new Promise((resolve) => { resolveCopy = resolve; })); const maps: any = { listMaps: vi.fn().mockResolvedValue([initial]), loadMap: vi.fn().mockResolvedValue(initial), createMap: vi.fn(), createPresentationVariant, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn(scopedProjection) }, maps); await screen.findByText('PP1'); openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Создать копию' })); fireEvent.change(screen.getByLabelText('Название новой компоновки'), { target: { value: 'Копия' } }); const submit = screen.getByRole('button', { name: 'Создать' }); fireEvent.click(submit); fireEvent.click(submit); expect(createPresentationVariant).toHaveBeenCalledTimes(1); await act(async () => { resolveCopy(initial); }); });
  it('disables deletion for the primary layout', async () => { const initial = saved(A, [[PP, 1, 2]]); const maps: any = { listMaps: vi.fn().mockResolvedValue([initial]), loadMap: vi.fn().mockResolvedValue(initial), createMap: vi.fn(), deletePresentationVariant: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn(scopedProjection) }, maps); await screen.findByText('PP1'); openLayout(); expect(screen.getByRole('button', { name: 'Удалить' })).toBeDisabled(); });
  it('confirms custom layout deletion in a dialog and reloads the primary layout', async () => { const primaryId = 'variant-primary'; const customId = 'variant-custom'; const primary = { ...saved(A, [[PP, 1, 2]]), active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: primaryId }, variants: [{ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: primaryId }, name: 'Основной' }, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId }, name: 'Копия' }] }; const custom = { ...primary, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId } }; const deletePresentationVariant = vi.fn().mockResolvedValue(undefined); const loadMap = vi.fn((_: string, variantId?: string) => Promise.resolve(variantId === primaryId ? primary : custom)); const maps: any = { listMaps: vi.fn().mockResolvedValue([custom]), loadMap, createMap: vi.fn(), deletePresentationVariant, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; const confirm = vi.spyOn(window, 'confirm'); renderPage({ loadProjection: vi.fn(scopedProjection) }, maps, `/map?map=${A}&view=physical&variant=${customId}`); await screen.findByText('PP1'); openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Удалить' })); expect(confirm).not.toHaveBeenCalled(); const dialog = screen.getByRole('dialog', { name: 'Удалить компоновку' }); expect(dialog).toHaveTextContent('Удалить компоновку «Копия»?'); expect(deletePresentationVariant).not.toHaveBeenCalled(); fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' })); await waitFor(() => expect(deletePresentationVariant).toHaveBeenCalledWith(A, customId)); await waitFor(() => expect(loadMap).toHaveBeenLastCalledWith(A, primaryId)); await waitFor(() => expect(screen.getByLabelText('Текущая компоновка')).toHaveValue(primaryId)); });
  it('keeps the custom layout active and shows a bounded error when confirmed layout deletion fails', async () => { const primaryId = 'variant-primary'; const customId = 'variant-custom'; const custom = { ...saved(A, [[PP, 1, 2]]), active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId }, variants: [{ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: primaryId }, name: 'Основной' }, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId }, name: 'Копия' }] }; const maps: any = { listMaps: vi.fn().mockResolvedValue([custom]), loadMap: vi.fn().mockResolvedValue(custom), createMap: vi.fn(), deletePresentationVariant: vi.fn().mockRejectedValue(new Error('raw failure')), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn(scopedProjection) }, maps, `/map?map=${A}&view=physical&variant=${customId}`); await screen.findByText('PP1'); openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Удалить' })); fireEvent.click(within(screen.getByRole('dialog', { name: 'Удалить компоновку' })).getByRole('button', { name: 'Удалить' })); expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось удалить компоновку карты.'); expect(screen.queryByText('raw failure')).not.toBeInTheDocument(); expect(screen.getByLabelText('Текущая компоновка')).toHaveValue(customId); });
  it('retries only the primary reload after acknowledged layout deletion', async () => { const primaryId = 'variant-primary'; const customId = 'variant-custom'; const primary = { ...saved(A, [[PP, 1, 2]]), active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: primaryId }, variants: [{ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: primaryId }, name: 'Основной' }, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId }, name: 'Копия' }] }; const custom = { ...primary, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId } }; const deletePresentationVariant = vi.fn().mockResolvedValue(undefined); let primaryReads = 0; const loadMap = vi.fn((_: string, variantId?: string) => variantId === primaryId && ++primaryReads === 1 ? Promise.reject(new Error('refresh failed')) : Promise.resolve(variantId === primaryId ? primary : custom)); const maps: any = { listMaps: vi.fn().mockResolvedValue([custom]), loadMap, createMap: vi.fn(), deletePresentationVariant, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn(scopedProjection) }, maps, `/map?map=${A}&view=physical&variant=${customId}`); await screen.findByText('PP1'); openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Удалить' })); fireEvent.click(within(screen.getByRole('dialog', { name: 'Удалить компоновку' })).getByRole('button', { name: 'Удалить' })); expect(await screen.findByRole('alert')).toHaveTextContent('Компоновка удалена, но карту не удалось обновить.'); expect(deletePresentationVariant).toHaveBeenCalledTimes(1); fireEvent.click(screen.getByRole('button', { name: 'Повторить обновление' })); await waitFor(() => expect(primaryReads).toBe(2)); expect(loadMap.mock.calls.filter(([, variantId]) => variantId === primaryId)).toEqual([[A, primaryId], [A, primaryId]]); expect(deletePresentationVariant).toHaveBeenCalledTimes(1); await waitFor(() => expect(screen.getByLabelText('Текущая компоновка')).toHaveValue(primaryId)); });
  it('shows refresh failure feedback only after the acknowledged primary reload rejects', async () => { const primaryId = 'variant-primary'; const customId = 'variant-custom'; const primary = { ...saved(A, [[PP, 1, 2]]), active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: primaryId }, variants: [{ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: primaryId }, name: 'Основной' }, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId }, name: 'Копия' }] }; const custom = { ...primary, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: customId } }; const deletePresentationVariant = vi.fn().mockResolvedValue(undefined); let rejectInitialPrimary!: (reason?: unknown) => void; let primaryReads = 0; const loadMap = vi.fn((_: string, variantId?: string) => { if (variantId !== primaryId) return Promise.resolve(custom); primaryReads += 1; return primaryReads === 1 ? new Promise((_, reject) => { rejectInitialPrimary = reject; }) : Promise.resolve(primary); }); const maps: any = { listMaps: vi.fn().mockResolvedValue([custom]), loadMap, createMap: vi.fn(), deletePresentationVariant, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn(scopedProjection) }, maps, `/map?map=${A}&view=physical&variant=${customId}`); await screen.findByText('PP1'); openLayout(); fireEvent.click(screen.getByRole('button', { name: 'Удалить' })); fireEvent.click(within(screen.getByRole('dialog', { name: 'Удалить компоновку' })).getByRole('button', { name: 'Удалить' })); await waitFor(() => expect(deletePresentationVariant).toHaveBeenCalledTimes(1)); await waitFor(() => expect(primaryReads).toBe(1)); expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: 'Повторить обновление' })).not.toBeInTheDocument(); await act(async () => { rejectInitialPrimary(new Error('refresh failed')); }); expect(await screen.findByRole('alert')).toHaveTextContent('Компоновка удалена, но карту не удалось обновить.'); fireEvent.click(screen.getByRole('button', { name: 'Повторить обновление' })); await waitFor(() => expect(primaryReads).toBe(2)); expect(deletePresentationVariant).toHaveBeenCalledTimes(1); expect(screen.getByLabelText('Текущая компоновка')).toHaveValue(primaryId); });
  it('writes the active variant for an initial placement', async () => {
    const variantId = 'variant-a';
    const active = { ...saved(A, [[PP, 500, 600]]), active_variant_ref: { entity_type: 'MapPresentationVariant', entity_id: variantId }, variants: [{ variant_ref: { entity_type: 'MapPresentationVariant', entity_id: variantId }, name: 'Основной' }] };
    const addPlacement = vi.fn().mockResolvedValue(undefined);
    const maps: any = { listMaps: vi.fn().mockResolvedValue([active]), loadMap: vi.fn().mockResolvedValue(active), createMap: vi.fn(), addPlacement, movePosition: vi.fn(), removePlacement: vi.fn() };
    renderPage({ loadProjection: vi.fn(scopedProjection) }, maps);
    await screen.findByText('PP1');
    fireEvent.click(screen.getByText('pane context'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'SW17' }));
    await waitFor(() => expect(addPlacement).toHaveBeenCalledWith(A, SW, 12, 34, undefined, variantId));
  });

                      it('searches only the active Physical Saved Map by case-insensitive display-name substring and selects the chosen result without changing the URL', async () => {
    const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, []), saved(B, [])]), loadMap: vi.fn((id: string) => Promise.resolve(id === A ? saved(A, [[PP, 1, 2], [PC, 3, 4]]) : saved(B, [[SW, 5, 6]]))), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() };
    renderPage({ loadProjection: vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(...request.scope.include_entities.map((ref: any) => ref.entity_id)))) }, maps);
    await screen.findByText('PP1');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Поиск объекта' }), { target: { value: 'p' } });
    expect(screen.getByRole('option', { name: 'PP1' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'PC1' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'SW1' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'PC1' }));
    expect(screen.getByTestId('inspector')).toHaveAttribute('data-selected', 'PC1');
    expect(screen.getByTestId('location')).toHaveTextContent(`map=${A}&view=physical`);
  });

  it('requires confirmation before deleting the selected map and allows cancellation', async () => { const deleteMap = vi.fn(); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [])), createMap: vi.fn(), deleteMap, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn() }, maps); await screen.findByTestId('canvas'); fireEvent.click(screen.getByRole('button', { name: 'Удалить карту' })); const dialog = screen.getByRole('dialog', { name: 'Удалить карту' }); expect(dialog).toHaveTextContent('Удалить карту «A»?'); expect(dialog).toHaveTextContent('Оборудование и подключения сохранятся.'); fireEvent.click(screen.getByRole('button', { name: 'Отмена' })); expect(deleteMap).not.toHaveBeenCalled(); });

  it('deletes the selected map, selects the ordered remaining map, and clears the stale query id', async () => { const deleteMap = vi.fn().mockResolvedValue(undefined); const maps: any = { listMaps: vi.fn().mockResolvedValueOnce([saved(A, []), saved(B, [])]).mockResolvedValue([saved(B, [])]), loadMap: vi.fn((id: string) => Promise.resolve(saved(id, []))), createMap: vi.fn(), deleteMap, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn() }, maps); await screen.findByTestId('canvas'); fireEvent.click(screen.getByRole('button', { name: 'Удалить карту' })); fireEvent.click(screen.getByRole('dialog', { name: 'Удалить карту' }).querySelectorAll('button')[1]); await waitFor(() => expect(deleteMap).toHaveBeenCalledWith(A)); await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`map=${B}`)); expect(screen.getByLabelText('Карты')).not.toHaveTextContent('A'); });

  it('enters the no-map state after deleting the last map', async () => { const maps: any = { listMaps: vi.fn().mockResolvedValueOnce([saved(A, [])]).mockResolvedValue([]), loadMap: vi.fn().mockResolvedValue(saved(A, [])), createMap: vi.fn(), deleteMap: vi.fn().mockResolvedValue(undefined), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn() }, maps); await screen.findByTestId('canvas'); fireEvent.click(screen.getByRole('button', { name: 'Удалить карту' })); fireEvent.click(screen.getByRole('dialog', { name: 'Удалить карту' }).querySelectorAll('button')[1]); expect(await screen.findByText('Создайте первую карту')).toBeInTheDocument(); await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent(`map=${A}`)); });

  it('keeps the selected map and allows deletion retry after a write failure', async () => { const deleteMap = vi.fn().mockRejectedValueOnce(new Error('delete failed')).mockResolvedValueOnce(undefined); const maps: any = { listMaps: vi.fn().mockResolvedValueOnce([saved(A, [])]).mockResolvedValue([]), loadMap: vi.fn().mockResolvedValue(saved(A, [])), createMap: vi.fn(), deleteMap, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn() }, maps); await screen.findByTestId('canvas'); fireEvent.click(screen.getByRole('button', { name: 'Удалить карту' })); fireEvent.click(screen.getByRole('dialog', { name: 'Удалить карту' }).querySelectorAll('button')[1]); expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось удалить карту.'); expect(screen.queryByText('delete failed')).not.toBeInTheDocument(); expect(screen.getByTestId('location')).toHaveTextContent(`map=${A}`); fireEvent.click(screen.getByRole('dialog', { name: 'Удалить карту' }).querySelectorAll('button')[1]); await waitFor(() => expect(deleteMap).toHaveBeenCalledTimes(2)); });
  it('shows a localized primary message for an HTTP or malformed SavedMap load failure', async () => { const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockRejectedValue(new Error('Malformed SavedMap response: HTTP 500')), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn() }, maps); expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить карту.'); expect(screen.queryByText(/Malformed SavedMap response|HTTP 500/)).not.toBeInTheDocument(); });

  it('retries only the list refresh after successful map deletion', async () => { const deleteMap = vi.fn().mockResolvedValue(undefined); const listMaps = vi.fn().mockResolvedValueOnce([saved(A, [])]).mockRejectedValueOnce(new Error('refresh failed')).mockResolvedValue([]); const maps: any = { listMaps, loadMap: vi.fn().mockResolvedValue(saved(A, [])), createMap: vi.fn(), deleteMap, addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn() }, maps); await screen.findByTestId('canvas'); fireEvent.click(screen.getByRole('button', { name: 'Удалить карту' })); fireEvent.click(screen.getByRole('dialog', { name: 'Удалить карту' }).querySelectorAll('button')[1]); expect(await screen.findByRole('button', { name: 'Повторить обновление' })).toBeInTheDocument(); expect(deleteMap).toHaveBeenCalledTimes(1); fireEvent.click(screen.getByRole('button', { name: 'Повторить обновление' })); await waitFor(() => expect(deleteMap).toHaveBeenCalledTimes(1)); });

  it('does not resurrect a deleted map from a stale list response', async () => { let resolveInitial!: (maps: any[]) => void; const initial = new Promise<any[]>((resolve) => { resolveInitial = resolve; }); const maps: any = { listMaps: vi.fn().mockImplementationOnce(() => initial).mockResolvedValue([]), loadMap: vi.fn().mockResolvedValue(saved(A, [])), createMap: vi.fn(), deleteMap: vi.fn().mockResolvedValue(undefined), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection: vi.fn() }, maps); await screen.findByTestId('canvas'); fireEvent.click(screen.getByRole('button', { name: 'Удалить карту' })); fireEvent.click(screen.getByRole('dialog', { name: 'Удалить карту' }).querySelectorAll('button')[1]); await act(async () => { resolveInitial([saved(A, [])]); }); expect(await screen.findByText('Создайте первую карту')).toBeInTheDocument(); expect(screen.getByTestId('location')).not.toHaveTextContent(`map=${A}`); });

  it('keeps a reachable artifact and selected branch across Logical to Physical without another trace request', async () => { const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(PP))); const tracePhysicalObjectsL1 = vi.fn(); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 1, 2]])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderMapPage({ dataSource: { loadProjection }, traceDataSource: { tracePhysicalObjectsL1 }, savedMapDataSource: maps, catalogInventoryDataSource: { loadCatalogInventory: vi.fn().mockResolvedValue(inventory) } }, `/map?map=${A}&view=logical`, <Location />); await screen.findByTestId('canvas'); fireEvent.click(screen.getByRole('button', { name: 'reachable' })); await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('view=physical')); expect(screen.getByTestId('trace-logical')).toHaveAttribute('data-artifact', 'REACHABLE'); expect(screen.getByTestId('trace-logical')).toHaveAttribute('data-branch', 'branch-a'); expect(tracePhysicalObjectsL1).not.toHaveBeenCalled(); });
  it('centers the first-map CTA and opens the existing creation dialog without requesting topology', async () => { const loadProjection = vi.fn(); const maps = { listMaps: vi.fn().mockResolvedValue([]), loadMap: vi.fn(), createMap: vi.fn(), deleteMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), setPositionLock: vi.fn(), createTextAnnotation: vi.fn(), replaceTextAnnotation: vi.fn(), deleteTextAnnotation: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps, '/map'); const emptyState = await screen.findByText('Создайте первую карту'); expect(emptyState.closest('.map-page__empty-state')).not.toBeNull(); const create = screen.getByRole('button', { name: 'Создать' }); expect(create).toHaveClass('primary-action'); fireEvent.click(create); expect(screen.getByRole('dialog', { name: 'Новая карта' })).toBeInTheDocument(); expect(loadProjection).not.toHaveBeenCalled(); });
  it('keeps an empty Physical Saved Map as a coordinate canvas without requesting topology or showing an empty-state message', async () => { const loadProjection = vi.fn(); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); expect(await screen.findByTestId('canvas')).toHaveAttribute('data-layer', 'L1'); expect(loadProjection).not.toHaveBeenCalled(); expect(screen.queryByText('Карта «A» пока пуста')).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: '+ Добавить на карту' })).not.toBeInTheDocument(); });
  it('shows first-run assistance for an existing SavedMap only after the presence check confirms an empty catalog', async () => { const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; const catalog = { loadCatalogInventory: vi.fn(), hasEquipment: vi.fn().mockResolvedValue(false) }; renderPage({ loadProjection: vi.fn() }, maps, undefined, catalog); const cta = await screen.findByRole('link', { name: 'Создать первое оборудование' }); expect(screen.getByText('Начните с первого объекта сети. Если для него ещё нет необходимых шаблонов, NetMap подскажет следующие шаги.')).toBeInTheDocument(); expect(cta).toHaveAttribute('href', '/infrastructure/objects/new'); });
  it('does not show first-run assistance for an empty SavedMap when equipment exists', async () => { const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; const catalog = { loadCatalogInventory: vi.fn(), hasEquipment: vi.fn().mockResolvedValue(true) }; renderPage({ loadProjection: vi.fn() }, maps, undefined, catalog); await waitFor(() => expect(catalog.hasEquipment).toHaveBeenCalledTimes(1)); expect(screen.queryByRole('link', { name: 'Создать первое оборудование' })).not.toBeInTheDocument(); });
  it('keeps first-map state limited to its existing CTA', async () => { const maps: any = { listMaps: vi.fn().mockResolvedValue([]), loadMap: vi.fn(), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; const catalog = { loadCatalogInventory: vi.fn(), hasEquipment: vi.fn().mockResolvedValue(false) }; renderPage({ loadProjection: vi.fn() }, maps, '/map', catalog); expect(await screen.findByRole('button', { name: 'Создать' })).toBeInTheDocument(); expect(screen.queryByRole('link', { name: 'Создать первое оборудование' })).not.toBeInTheDocument(); expect(catalog.hasEquipment).not.toHaveBeenCalled(); });
  it('does not infer empty equipment while inventory is pending or after it fails', async () => { let resolvePresence!: (value: boolean) => void; const pending = new Promise<boolean>((resolve) => { resolvePresence = resolve; }); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; const catalog = { loadCatalogInventory: vi.fn(), hasEquipment: vi.fn().mockReturnValue(pending) }; const page = renderPage({ loadProjection: vi.fn() }, maps, undefined, catalog); await waitFor(() => expect(catalog.hasEquipment).toHaveBeenCalledTimes(1)); expect(screen.queryByRole('link', { name: 'Создать первое оборудование' })).not.toBeInTheDocument(); await act(async () => { resolvePresence(true); }); page.unmount(); const failedCatalog = { loadCatalogInventory: vi.fn(), hasEquipment: vi.fn().mockRejectedValue(new Error('presence failed')) }; renderPage({ loadProjection: vi.fn() }, maps, undefined, failedCatalog); await waitFor(() => expect(failedCatalog.hasEquipment).toHaveBeenCalledTimes(1)); expect(screen.queryByRole('link', { name: 'Создать первое оборудование' })).not.toBeInTheDocument(); });
  it('uses exact placement scope for both visible views, expands only physical interstitial cables, and requests L2 only in logical view', async () => { const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(PP, SW))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 100, 200], [SW, 300, 400]])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); expect(loadProjection.mock.calls.some(([request]) => request.layer === 'L2')).toBe(false); expect(loadProjection.mock.calls.some(([request]) => request.layer === 'L1' && request.include_cable_continuations === true && request.scope.include_entities.map((ref: any) => ref.entity_id).join(',') === `${PP},${SW}`)).toBe(true); fireEvent.click(screen.getByRole('button', { name: 'Логическая' })); await waitFor(() => expect(loadProjection.mock.calls.some(([request]) => request.layer === 'L2' && request.include_cable_continuations === undefined && request.scope.include_entities.map((ref: any) => ref.entity_id).join(',') === `${PP},${SW}`)).toBe(true)); expect(loadProjection.mock.calls.filter(([request]) => request.layer === 'L2')).toHaveLength(1); });
  it('applies positions and frames from one authoritative move response immediately', async () => {
    const initial = saved(A, [[PP, 10, 20], [SW, 200, 300]]);
    const authoritative = { ...saved(A, [[PP, 77, 88], [SW, 200, 900]]), location_states: [{ location_ref: { ref_type: 'CANONICAL_FACT', entity_type: 'Location', entity_id: 'room' }, collapsed: false, visible_direct_elements: [], geometry: { x: 57, y: 48, width: 300, height: 200, edge: 'right', offset: .5 } }] };
    const maps: any = { listMaps: vi.fn().mockResolvedValue([initial]), loadMap: vi.fn().mockResolvedValue(initial), movePosition: vi.fn().mockResolvedValue(authoritative) };
    renderMapPage({ dataSource: { loadProjection: vi.fn(scopedProjection) }, savedMapDataSource: maps, locationDataSource: { loadLocations: vi.fn().mockResolvedValue([{ location_ref: { ref_type: 'CANONICAL_FACT', entity_type: 'Location', entity_id: 'room' }, name: 'Room', type: null, parent_location_ref: null }]) } as any }, '/map?map=' + A + '&view=physical', <Location />);
    await screen.findByText('PP1'); const reads = maps.loadMap.mock.calls.length;
    fireEvent.click(screen.getByText('drag'));
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('900')));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-location-frames', expect.stringContaining('"x":57'));
    expect(maps.loadMap).toHaveBeenCalledTimes(reads);
  });
  it.each(['map', 'variant'])('does not apply a pending move response after switching %s', async target => {
    const initial = { ...saved(A, [[PP, 10, 20]]), variants: [{ variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: 'variant-' + A }, name: 'Основной' }, { variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: 'copy' }, name: 'Копия' }] };
    const copy = { ...initial, active_variant_ref: { entity_type: 'MapPresentationVariant' as const, entity_id: 'copy' }, placements: saved(A, [[PP, 555, 666]]).placements };
    const other = saved(B, [[SW, 333, 444]]);
    let resolve!: (value: unknown) => void;
    const maps: any = { listMaps: vi.fn().mockResolvedValue([initial, other]), loadMap: vi.fn((id, variant) => Promise.resolve(id === B ? other : variant === 'copy' ? copy : initial)), movePosition: vi.fn(() => new Promise(r => { resolve = r; })) };
    renderPage({ loadProjection: vi.fn(scopedProjection) }, maps);
    await screen.findByText('PP1'); fireEvent.click(screen.getByText('drag'));
    if (target === 'map') selectToolbarOption('Карты', 'B'); else { openLayout(); selectToolbarOption('Текущая компоновка', 'Копия'); }
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining(target === 'map' ? '333' : '555')));
    await act(async () => resolve(saved(A, [[PP, 77, 88]])));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining(target === 'map' ? '333' : '555'));
  });
  it('acknowledges a physical drag locally without reloading map or projection', async () => { const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(PP))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 100, 200, 300, 400]])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn().mockResolvedValue(saved(A, [[PP, 77, 88, 300, 400]])), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); const mapLoads = maps.loadMap.mock.calls.length; const projectionLoads = loadProjection.mock.calls.length; expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('100')); fireEvent.click(screen.getByText('drag')); await waitFor(() => expect(maps.movePosition).toHaveBeenCalledWith(A, PP, 'physical', 77, 88, undefined, `variant-${A}`)); expect(maps.loadMap).toHaveBeenCalledTimes(mapLoads); expect(loadProjection).toHaveBeenCalledTimes(projectionLoads); expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('77')); fireEvent.click(screen.getByRole('button', { name: 'Логическая' })); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('300'))); });
  it('rolls a failed physical drag back from the authoritative map without reloading projection', async () => { const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(PP))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 100, 200]])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn().mockRejectedValue(new Error('failed')), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); const projectionLoads = loadProjection.mock.calls.length; fireEvent.click(screen.getByText('drag')); await waitFor(() => expect(maps.loadMap).toHaveBeenCalledTimes(2)); expect(loadProjection).toHaveBeenCalledTimes(projectionLoads); expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('100')); });
  it('uses independent per-view coordinates and initializes missing logical positions with ELK', async () => { const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(PP))); let authoritative = saved(A, [[PP, 100, 200]]); const movePosition = vi.fn().mockImplementation(async () => { authoritative = saved(A, [[PP, 100, 200, 77, 88]]); return authoritative; }); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn(() => Promise.resolve(authoritative)), createMap: vi.fn(), addPlacement: vi.fn(), movePosition, removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('100')); fireEvent.click(screen.getByRole('button', { name: 'Логическая' })); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-scene', `${A}/logical`)); expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', '{}'); fireEvent.click(screen.getByText('drag')); await waitFor(() => expect(movePosition).toHaveBeenCalledWith(A, PP, 'logical', 77, 88, undefined, `variant-${A}`)); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('77'))); fireEvent.click(screen.getByRole('button', { name: 'Физическая' })); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('100'))); });
  it('does not render a new view scene with the previous projection or its fallback positions', async () => { let resolveLogical!: (value: TopologyProjectionDocument) => void; const logicalProjection = new Promise<TopologyProjectionDocument>((resolve) => { resolveLogical = resolve; }); const loadProjection = vi.fn((request) => request.layer === 'L2' ? logicalProjection : Promise.resolve(physical(PP))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 100, 200, 300, 400]])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); fireEvent.click(screen.getByRole('button', { name: 'Логическая' })); expect(screen.queryByTestId('canvas')).not.toBeInTheDocument(); await act(async () => { resolveLogical(logical); }); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-scene', `${A}/logical`)); expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('300')); });
  it('waits for the selected map projection before restoring that map positions', async () => { let resolveB!: (value: ReturnType<typeof saved>) => void; const mapB = new Promise<ReturnType<typeof saved>>((resolve) => { resolveB = resolve; }); const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(...request.scope.include_entities.map((ref: any) => ref.entity_id)))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, []), saved(B, [])]), loadMap: vi.fn((id) => id === A ? Promise.resolve(saved(A, [[PP, 10, 20]])) : mapB), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('10')); fireEvent.change(screen.getByLabelText('Карты'), { target: { value: B } }); expect(screen.queryByTestId('canvas')).not.toBeInTheDocument(); await act(async () => { resolveB(saved(B, [[PP, 70, 80]])); }); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-scene', `${B}/physical`)); expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('70')); fireEvent.change(screen.getByLabelText('Карты'), { target: { value: A } }); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-scene', `${A}/physical`)); expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('10')); });
  it('clears stale selection on map switch and keeps remove separate from canonical delete', async () => { const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(PP))); const removePlacement = vi.fn().mockResolvedValue(undefined); const deletePhysicalObject = vi.fn(); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, []), saved(B, [])]), loadMap: vi.fn((id) => Promise.resolve(id === A ? saved(A, [[PP, 1, 2]]) : saved(B, []))), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement }; renderMapPage({ dataSource: { loadProjection }, deviceDetailsDataSource: { loadDeviceDetails: vi.fn() }, savedMapDataSource: maps, physicalObjectDeleteDataSource: { deletePhysicalObject } }, `/map?map=${A}&view=physical`, <Location />); await screen.findByText('PP1'); fireEvent.click(screen.getByText('PP1')); expect(await screen.findByTestId('inspector')).toBeInTheDocument(); fireEvent.change(screen.getByLabelText('Карты'), { target: { value: B } }); await waitFor(() => expect(screen.queryByTestId('inspector')).not.toBeInTheDocument()); });
  it('uses catalog inventory candidates and a scoped geometry projection for context-menu insertion', async () => { const loadProjection = vi.fn(scopedProjection); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 1, 2]])), createMap: vi.fn(), addPlacement: vi.fn().mockResolvedValue(undefined), movePosition: vi.fn(), removePlacement: vi.fn() }; const catalog = { loadCatalogInventory: vi.fn().mockResolvedValue(inventory) }; renderPage({ loadProjection }, maps, undefined, catalog); await screen.findByText('PP1'); fireEvent.click(screen.getByText('pane context')); fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' })); expect(await screen.findByText('SW17')).toBeInTheDocument(); expect(screen.getByText('Z2')).toBeInTheDocument(); expect(screen.queryByText('Cable')).not.toBeInTheDocument(); expect(catalog.loadCatalogInventory).toHaveBeenCalled(); fireEvent.click(screen.getByRole('button', { name: 'SW17' })); await waitFor(() => expect(maps.addPlacement).toHaveBeenCalledWith(A, SW, expect.any(Number), expect.any(Number), undefined, `variant-${A}`)); expect(loadProjection).toHaveBeenCalledWith(expect.objectContaining({ layer: 'L1', detail_level: 'PHYSICAL_OBJECT', scope: expect.objectContaining({ include_entities: [expect.objectContaining({ entity_id: SW })] }) })); });
  it('uses the converted empty-pane flow coordinate for a free insertion anchor', async () => { const loadProjection = vi.fn(scopedProjection); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 500, 600]])), createMap: vi.fn(), addPlacement: vi.fn().mockResolvedValue(undefined), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); fireEvent.click(screen.getByText('pane context')); fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' })); await screen.findByText('SW17'); fireEvent.click(screen.getByRole('button', { name: 'SW17' })); await waitFor(() => expect(maps.addPlacement).toHaveBeenCalledWith(A, SW, 12, 34, undefined, `variant-${A}`)); });
  it('uses nearest-free placement when the context insertion anchor is occupied', async () => { const loadProjection = vi.fn(scopedProjection); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 0, 0]])), createMap: vi.fn(), addPlacement: vi.fn().mockResolvedValue(undefined), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); fireEvent.click(screen.getByText('pane context')); fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' })); fireEvent.click(await screen.findByRole('button', { name: 'SW17' })); await waitFor(() => expect(maps.addPlacement).toHaveBeenCalledTimes(1)); expect(maps.addPlacement).not.toHaveBeenCalledWith(A, SW, 12, 34); });
  it('uses the minimum Blueprint sizing policy for context-menu insertion', async () => { const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : { ...physical(...request.scope.include_entities.map((ref: any) => ref.entity_id)), nodes: request.scope.include_entities.map((ref: any) => node(ref.entity_id, ref.entity_id === SW ? 'SW17' : 'PP1', ref.entity_id === SW ? blueprintPresentation() : {})) })); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 500, 600]])), createMap: vi.fn(), addPlacement: vi.fn().mockResolvedValue(undefined), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); fireEvent.click(screen.getByText('pane context')); fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' })); fireEvent.click(await screen.findByRole('button', { name: 'SW17' })); await waitFor(() => expect(maps.addPlacement).toHaveBeenCalledWith(A, SW, 12, 34, 32, `variant-${A}`)); });
  it('uses the dense Blueprint minimum both for collision preflight and persisted placement width', async () => { const denseSlots = Array.from({ length: 16 }, (_, index) => ({ x: (index + .5) / 16, y: .5 })); const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : { ...physical(...request.scope.include_entities.map((ref: any) => ref.entity_id)), nodes: request.scope.include_entities.map((ref: any) => node(ref.entity_id, ref.entity_id === SW ? 'SW17' : 'PP1', ref.entity_id === SW ? blueprintPresentation(denseSlots) : {})) })); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 12, 34]])), createMap: vi.fn().mockResolvedValue(undefined), addPlacement: vi.fn().mockResolvedValue(undefined), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); fireEvent.click(screen.getByText('pane context')); fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' })); fireEvent.click(await screen.findByRole('button', { name: 'SW17' })); await waitFor(() => expect(maps.addPlacement).toHaveBeenCalledWith(A, SW, expect.any(Number), expect.any(Number), 160, `variant-${A}`)); expect(maps.addPlacement).not.toHaveBeenCalledWith(A, SW, 12, 34, 160, `variant-${A}`); });
  it('applies the historical default display width and preserves a resized width across later movement', async () => { const blueprint = { blueprint_presentation: { body: { kind: 'RECTANGLE', width: 480, height: 60 }, panels: [{ panel_key: 'panel-1', panel_number: 1, display_name: 'Панель 1', x: 0, y: 0, width: 480, height: 60 }], slots: [] } }; const variantId = 'variant-a'; const historical = { ...saved(A, [[PP, 100, 200]]), active_variant_ref: { entity_type: 'MapPresentationVariant', entity_id: variantId }, variants: [{ variant_ref: { entity_type: 'MapPresentationVariant', entity_id: variantId }, name: 'Основной' }], placements: [{ physical_object_ref: node(PP, 'PP1').source_refs[0], positions: { 'L1/PHYSICAL_OBJECT': { x: 100, y: 200, locked: false } } }] }; const source = { loadProjection: vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : { ...physical(PP), nodes: [node(PP, 'PP1', blueprint)] })) }; const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(historical), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn().mockImplementation(async (_map, _obj, _view, x, y, width) => ({ ...historical, placements: [{ ...historical.placements[0], positions: { 'L1/PHYSICAL_OBJECT': { x, y, locked: false, display_width: width ?? 320 } } }] })), removePlacement: vi.fn() }; renderPage(source, maps); await screen.findByText('PP1'); expect(screen.getByTestId('canvas')).toHaveAttribute('data-display-widths', expect.stringContaining('240')); fireEvent.click(screen.getByText('resize')); await waitFor(() => expect(maps.movePosition).toHaveBeenCalledWith(A, PP, 'physical', 100, 200, 320, variantId)); expect(screen.getByTestId('canvas')).toHaveAttribute('data-display-widths', expect.stringContaining('320')); fireEvent.click(screen.getByText('drag')); await waitFor(() => expect(maps.movePosition).toHaveBeenLastCalledWith(A, PP, 'physical', 77, 88, undefined, variantId)); expect(screen.getByTestId('canvas')).toHaveAttribute('data-display-widths', expect.stringContaining('320')); });
  it('does not write after a cancelled insertion preflight resolves', async () => { let resolveCandidate!: (value: TopologyProjectionDocument) => void; const candidate = new Promise<TopologyProjectionDocument>((resolve) => { resolveCandidate = resolve; }); const loadProjection = vi.fn((request) => request.layer === 'L2' ? Promise.resolve(logical) : request.scope.include_entities[0]?.entity_id === SW ? candidate : Promise.resolve(physical(...request.scope.include_entities.map((ref: any) => ref.entity_id)))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 500, 600]])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); fireEvent.click(screen.getByText('pane context')); fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' })); fireEvent.click(await screen.findByRole('button', { name: 'SW17' })); expect(await screen.findByText('Определяем место на карте…')).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: 'Закрыть' })); await act(async () => { resolveCandidate(physical(SW)); }); await waitFor(() => expect(maps.addPlacement).not.toHaveBeenCalled()); });
  it('uses the latest confirmed scene coordinates when a pending insertion preflight resolves', async () => { let resolveCandidate!: (value: TopologyProjectionDocument) => void; const candidate = new Promise<TopologyProjectionDocument>((resolve) => { resolveCandidate = resolve; }); const loadProjection = vi.fn((request) => request.layer === 'L2' ? Promise.resolve(logical) : request.scope.include_entities[0]?.entity_id === SW ? candidate : Promise.resolve(physical(...request.scope.include_entities.map((ref: any) => ref.entity_id)))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 500, 600]])), createMap: vi.fn(), addPlacement: vi.fn().mockResolvedValue(undefined), movePosition: vi.fn().mockResolvedValue(saved(A, [[PP, 77, 88]])), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); fireEvent.click(screen.getByText('pane context')); fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' })); fireEvent.click(await screen.findByRole('button', { name: 'SW17' })); expect(await screen.findByText('Определяем место на карте…')).toBeInTheDocument(); fireEvent.click(screen.getByText('drag')); await waitFor(() => expect(maps.movePosition).toHaveBeenCalledWith(A, PP, 'physical', 77, 88, undefined, `variant-${A}`)); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-position', expect.stringContaining('77'))); await act(async () => { resolveCandidate(physical(SW)); }); await waitFor(() => expect(maps.addPlacement).toHaveBeenCalledTimes(1)); expect(maps.addPlacement).not.toHaveBeenCalledWith(A, SW, 12, 34, undefined, `variant-${A}`); });
  it('does not write when the bounded candidate projection cannot provide geometry', async () => { const loadProjection = vi.fn((request) => request.layer === 'L2' ? Promise.resolve(logical) : request.scope.include_entities[0]?.entity_id === SW ? Promise.reject(new Error('projection failed')) : Promise.resolve(physical(...request.scope.include_entities.map((ref: any) => ref.entity_id)))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 500, 600]])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); fireEvent.click(screen.getByText('pane context')); fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' })); fireEvent.click(await screen.findByRole('button', { name: 'SW17' })); expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось определить размеры объекта для размещения.'); expect(maps.addPlacement).not.toHaveBeenCalled(); });
  it('does not repeat placement POST or geometry preflight when the authoritative refresh fails', async () => { const initial = saved(A, [[PP, 1, 2]]); const loadProjection = vi.fn(scopedProjection); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error('refresh failed')).mockResolvedValueOnce(saved(A, [[PP, 1, 2], [SW, 123, 456]])), createMap: vi.fn(), addPlacement: vi.fn().mockResolvedValue(undefined), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); fireEvent.click(screen.getByText('pane context')); fireEvent.click(screen.getByRole('menuitem', { name: 'Добавить на карту…' })); await screen.findByRole('button', { name: 'SW17' }); fireEvent.click(screen.getByRole('button', { name: 'SW17' })); expect(await screen.findByRole('button', { name: 'Повторить обновление' })).toBeInTheDocument(); expect(maps.addPlacement).toHaveBeenCalledTimes(1); const preflights = loadProjection.mock.calls.filter(([request]) => request.layer === 'L1' && request.scope.include_entities.length === 1 && request.scope.include_entities[0].entity_id === SW).length; fireEvent.click(screen.getByRole('button', { name: 'Повторить обновление' })); await waitFor(() => expect(maps.loadMap).toHaveBeenCalledTimes(4)); expect(maps.addPlacement).toHaveBeenCalledTimes(1); expect(loadProjection.mock.calls.filter(([request]) => request.layer === 'L1' && request.scope.include_entities.length === 1 && request.scope.include_entities[0].entity_id === SW)).toHaveLength(preflights); });
  it('uses the viewport centre as the object centre for add intent, then focuses the refreshed object', async () => { const loadProjection = vi.fn(scopedProjection); const initial = saved(A, [[PP, 1, 2]]); const refreshed = saved(A, [[PP, 1, 2], [SW, 17, 384]]); let placementSaved = false; const addPlacement = vi.fn(async () => { placementSaved = true; }); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn(() => Promise.resolve(placementSaved ? refreshed : initial)), createMap: vi.fn(), addPlacement, movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps, `/map?map=${A}&view=physical&add=${SW}`); const add = await screen.findByRole('button', { name: 'Добавить' }); expect(addPlacement).not.toHaveBeenCalled(); await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent(`add=${SW}`)); fireEvent.click(add); await waitFor(() => expect(addPlacement).toHaveBeenCalledWith(A, SW, 17, 384, undefined, `variant-${A}`)); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-focus', SW)); });
  it('consumes an already-placed add intent without creating another placement and reveals it', async () => { const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(PP))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(saved(A, [[PP, 1, 2]])), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps, `/map?map=${A}&view=physical&add=${PP}`); await screen.findByText('PP1'); await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`?map=${A}&view=physical&focus=${PP}`)); expect(screen.getByTestId('canvas')).toHaveAttribute('data-focus', PP); expect(screen.queryByRole('dialog', { name: 'Добавить на карту' })).not.toBeInTheDocument(); expect(maps.addPlacement).not.toHaveBeenCalled(); });
  it('keeps Physical and Logical placement locks independent', async () => { const lockedMap = { ...saved(A, [[PP, 1, 2, 3, 4]]), placements: [{ physical_object_ref: node(PP, 'PP1').source_refs[0], positions: { 'L1/PHYSICAL_OBJECT': { x: 1, y: 2, locked: true }, 'L2/DEVICE': { x: 3, y: 4, locked: false } } }] }; const loadProjection = vi.fn((request) => Promise.resolve(request.layer === 'L2' ? logical : physical(PP))); const maps: any = { listMaps: vi.fn().mockResolvedValue([saved(A, [])]), loadMap: vi.fn().mockResolvedValue(lockedMap), createMap: vi.fn(), addPlacement: vi.fn(), movePosition: vi.fn(), setPositionLock: vi.fn(), removePlacement: vi.fn() }; renderPage({ loadProjection }, maps); await screen.findByText('PP1'); expect(screen.getByTestId('canvas')).toHaveAttribute('data-locked', expect.stringContaining(`node-${PP}`)); fireEvent.click(screen.getByRole('button', { name: 'Логическая' })); await waitFor(() => expect(screen.getByTestId('canvas')).toHaveAttribute('data-scene', `${A}/logical`)); expect(screen.getByTestId('canvas')).toHaveAttribute('data-locked', '[]'); });
});

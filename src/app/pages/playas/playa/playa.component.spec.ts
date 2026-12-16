import { NO_ERRORS_SCHEMA } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { EMPTY, NEVER, Subject, of, throwError } from 'rxjs';

import { PlayaComponent } from './playa.component';
import { CurrentPlayaService } from '../../../services/current-playa.service';
import { LoginService } from '../../../services/login.service';
import { WebSocketService } from '../../../services/websocket.service';

const HOUR = 3_600_000;

const fakeWebSocket = (events: object = {}) => ({
  connect() {}, joinPlayaRoom() {}, leavePlayaRoom() {}, disconnect() {},
  isConnected: () => false,
  onVehicleDetected: () => NEVER, onVehiclePlateUpdated: () => NEVER, onVehicleImageUpdated: () => NEVER,
  onVehicleDiscarded: () => NEVER, onPlayaClosed: () => NEVER, getConnectionStatus: () => NEVER,
  ...events,
});

describe('PlayaComponent: exit by ticket', () => {
  let fixture: ComponentFixture<PlayaComponent>;
  let component: PlayaComponent;
  let api: jasmine.SpyObj<CurrentPlayaService>;
  let notify: jasmine.Spy;
  let printSale: jasmine.Spy;
  let payment: Subject<any>;

  const inside = (fields: object) => ({
    id_playa: 17,
    hora_entrada: new Date(Date.now() - 1.5 * HOUR).toISOString(),
    hora_salida: null,
    state: 1,
    total_pagar: null,
    ...fields,
  });

  beforeEach(() => {
    const playa = { id_playa: 17, nombre: 'Test', tarifaAuto: 4, tarifaMoto: 2, tolerancia: 0, direccion: 'X' };
    payment = new Subject();
    api = jasmine.createSpyObj('CurrentPlayaService', [
      'getCurrentPlaya', 'setCurrentPlaya', 'getPlacas', 'getPlacasMotos', 'getAbonos',
      'carroPagoTicketVenta', 'motoPagoTicketVenta', 'updatePlate',
    ]);
    api.getCurrentPlaya.and.returnValue(playa);
    api.getPlacas.and.callFake(() =>
      of([
        inside({ id_auto: 345, placa: 'V1S-209' }),
        inside({ id_auto: 346, placa: 'ABC-123' }),
        inside({ id_auto: 347, placa: 'ZZZ-999', state: 2, hora_salida: new Date().toISOString(), total_pagar: '4.00' }),
      ] as any)
    );
    api.getPlacasMotos.and.callFake(() => of([inside({ id_moto: 345, placa: '1234-XX' })]));
    api.getAbonos.and.returnValue(of([]));
    api.carroPagoTicketVenta.and.returnValue(payment);

    TestBed.configureTestingModule({
      declarations: [PlayaComponent],
      imports: [CommonModule, FormsModule],
      providers: [
        DatePipe,
        { provide: CurrentPlayaService, useValue: api },
        { provide: WebSocketService, useValue: fakeWebSocket() },
        { provide: LoginService, useValue: { getCurrentUser: () => null } },
        { provide: Router, useValue: { navigate() {} } },
        { provide: HttpClient, useValue: { get: () => EMPTY } },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    });
    fixture = TestBed.createComponent(PlayaComponent);
    component = fixture.componentInstance;
    notify = spyOn(component, 'showNotification');
    printSale = spyOn(component.pdfClient, 'generateTicketVentaPDF');
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  const query = <T extends HTMLElement>(selector: string): T =>
    fixture.nativeElement.querySelector(selector);
  const dialog = () => query('[role="dialog"]');
  const dialogButton = (label: string) =>
    Array.from(dialog().querySelectorAll('button')).find((b) => b.textContent!.includes(label))!;

  /** Types like a scanner: into the focused element, or the page if none. */
  function scan(code: string): KeyboardEvent {
    let last!: KeyboardEvent;
    for (const key of [...code, 'Enter']) {
      const target = document.activeElement ?? document.body;
      last = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      target.dispatchEvent(last);
      if (key.length === 1 && target instanceof HTMLInputElement) {
        target.value += key;
        target.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    fixture.detectChanges();
    return last;
  }

  const settle = () =>
    new Promise<void>((resolve) => setTimeout(() => (fixture.detectChanges(), resolve())));

  it('opens the vehicle and charges nothing until it is confirmed', async () => {
    scan('PL17A345');
    await settle();
    expect(dialog().textContent).toContain('V1S-209');
    expect(dialog().textContent).toContain('1 h 30 min');
    expect(dialog().textContent).toContain('S/. 8.00');
    expect(document.activeElement).toBe(dialog());
    expect(api.carroPagoTicketVenta).not.toHaveBeenCalled();
  });

  it('charges once on a double click, then prints the sale ticket', () => {
    scan('PL17A345');
    const charge = dialogButton('Cobrar e imprimir');
    charge.click();
    charge.click();
    expect(api.carroPagoTicketVenta).toHaveBeenCalledTimes(1);
    expect(printSale).not.toHaveBeenCalled();

    payment.next({ total_pagar: 8, horas_cobradas: 2, ticket_id: 5, hora_salida: new Date().toISOString() });
    payment.complete();
    fixture.detectChanges();
    expect(printSale).toHaveBeenCalledTimes(1);
    expect(printSale.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ id_auto: 345, total_pagar: '8.00' }));
    expect(dialog()).toBeNull();
  });

  it('keeps the dialog open and prints nothing when the charge fails', () => {
    api.carroPagoTicketVenta.and.returnValue(throwError(() => new Error('offline')));
    spyOn(console, 'error');
    scan('PL17A345');
    dialogButton('Cobrar e imprimir').click();
    fixture.detectChanges();
    expect(dialogButton('Cobrar e imprimir').disabled).toBeFalse();
    expect(printSale).not.toHaveBeenCalled();
  });

  it('registers the exit of an abonado without printing', () => {
    api.getAbonos.and.returnValue(
      of([{ id_abono: 1, placa: 'V1S209', vigente_desde: new Date(Date.now() - 24 * HOUR), vigente_hasta: new Date(Date.now() + HOUR) }] as any)
    );
    component.loadAbonos();
    scan('PL17A345');
    expect(dialog().textContent).toContain('Abonado, sin cobro');
    dialogButton('Registrar salida').click();
    payment.next({ abonado: true, total_pagar: 0, hora_salida: new Date().toISOString() });
    payment.complete();
    fixture.detectChanges();
    expect(dialog()).toBeNull();
    expect(printSale).not.toHaveBeenCalled();
  });

  it('switches to the next ticket, and tells a moto from an auto with the same id', () => {
    scan('PL17A345');
    scan('PL17M345');
    expect(dialog().textContent).toContain('1234-XX');
    expect(dialog().textContent).not.toContain('V1S-209');
  });

  it('does not press the focused charge button with the Enter of a scan', () => {
    scan('PL17A345');
    dialogButton('Cobrar e imprimir').focus();
    expect(scan('PL17A346').defaultPrevented).toBeTrue();
    expect(dialog().textContent).toContain('ABC-123');
    expect(api.carroPagoTicketVenta).not.toHaveBeenCalled();
  });

  it('closes with Esc', () => {
    scan('PL17A345');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(dialog()).toBeNull();
  });

  it('gives the focused field its text back', () => {
    const search = query<HTMLInputElement>('input[placeholder="Buscar por placa"]');
    search.focus();
    search.value = 'V1S';
    search.dispatchEvent(new Event('input'));
    scan('PL17A345');
    expect(search.value).toBe('V1S');
    expect(component.filtro).toBe('V1S');
  });

  it('does not save a half-edited plate, and returns to it', async () => {
    query<HTMLButtonElement>('[data-plate-id="auto-346"]').click();
    fixture.detectChanges();
    const input = query<HTMLInputElement>('.plate-input');
    input.value = 'ABC-12';
    input.dispatchEvent(new Event('input'));
    scan('PL17A345');
    await settle();
    expect(document.activeElement).toBe(dialog());
    expect(component.plateDraft).toBe('ABC-12');

    dialogButton('Cancelar').click();
    await settle();
    expect(document.activeElement).toBe(input);
    expect(api.updatePlate).not.toHaveBeenCalled();
  });

  it('leaves normal typing and Enter alone', () => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBeFalse();
  });

  it('refuses a ticket of another playa, closing the previous vehicle', () => {
    scan('PL17A345');
    scan('PL18A345');
    expect(notify).toHaveBeenCalledWith('Este ticket es de otra playa', 'error');
    expect(dialog()).toBeNull();
  });

  it('only reports a vehicle that already paid', () => {
    scan('PL17A347');
    expect(notify.calls.mostRecent().args[0]).toMatch(/^Ya pagado: ZZZ-999, salió a las \d\d:\d\d [AP]M$/);
    expect(dialog()).toBeNull();
  });

  it('reloads the list once for an unknown vehicle', () => {
    api.getPlacas.calls.reset();
    scan('PL17A999');
    expect(api.getPlacas).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      'No se encontró el vehículo de este ticket. Puede haberse cobrado o descartado otro día.',
      'error'
    );
  });

  it('finds a vehicle that only the reload brings', () => {
    api.getPlacas.and.returnValue(of([inside({ id_auto: 999, placa: 'NEW-111' })] as any));
    scan('PL17A999');
    expect(dialog().textContent).toContain('NEW-111');
  });

  it('does not call a vehicle missing when the reload failed, and keeps the list', () => {
    api.getPlacas.and.returnValue(throwError(() => new Error('offline')));
    scan('PL17A999');
    expect(notify.calls.mostRecent().args[0]).toContain('revisa la conexión');
    expect(component.placas.length).toBe(4);
  });

  it('accepts a code typed by hand, and rejects a wrong one', () => {
    component.ticketCodeInput = 'nope';
    component.submitTicketCode();
    expect(notify).toHaveBeenCalledWith('Código de ticket no válido', 'error');
    component.ticketCodeInput = 'pl17a345';
    component.submitTicketCode();
    fixture.detectChanges();
    expect(dialog().textContent).toContain('V1S-209');
    expect(component.ticketCodeInput).toBe('');
  });
});

describe('PlayaComponent: discarded vehicles, days and closing', () => {
  // 10:00 AM in Lima on 16/12.
  const NOW = new Date('2026-12-16T15:00:00.000Z');
  const DISCARDED = { state: 2, hora_salida: '2026-12-16T14:30:00.000Z', descartado_por: 'Ana', descartado_en: '2026-12-16T14:30:00.000Z' };

  let fixture: ComponentFixture<PlayaComponent>;
  let component: PlayaComponent;
  let api: jasmine.SpyObj<CurrentPlayaService>;
  let notify: jasmine.Spy;
  let navigate: jasmine.Spy;
  let http: { get: jasmine.Spy; post: jasmine.Spy };
  let discarded$: Subject<any>;
  let closed$: Subject<any>;
  let connected$: Subject<boolean>;
  let autos: any[];

  const auto = (id_auto: number, placa: string, hora_entrada: string, fields: object = {}) => ({
    id_auto, id_playa: 17, placa, hora_entrada, hora_salida: null, state: 1, total_pagar: null, ...fields,
  });

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(NOW);

    autos = [
      auto(1, 'HOY-001', '2026-12-16T13:00:00.000Z'),
      auto(2, 'HOY-002', '2026-12-16T05:00:00.000Z', { state: 0 }),
      auto(3, 'AYE-003', '2026-12-16T01:37:00.000Z'),
      auto(4, 'OLD-004', '2026-12-15T01:37:00.000Z'),
      auto(5, 'PAG-005', '2026-12-16T12:00:00.000Z', { state: 2, hora_salida: '2026-12-16T14:00:00.000Z', total_pagar: '8.00' }),
      auto(6, 'DES-006', '2026-12-16T12:00:00.000Z', DISCARDED),
    ];
    api = jasmine.createSpyObj('CurrentPlayaService', [
      'getCurrentPlaya', 'setCurrentPlaya', 'clearCurrentPlaya', 'getPlacas', 'getPlacasMotos', 'getAbonos',
      'carroPagoTicketVenta', 'discardVehicle',
    ]);
    api.getCurrentPlaya.and.returnValue({ id_playa: 17, nombre: 'Test', tarifaAuto: 4, tarifaMoto: 2, tolerancia: 0, direccion: 'X' });
    api.getPlacas.and.callFake(() => of(autos.map((a) => ({ ...a }))));
    api.getPlacasMotos.and.callFake(() => of([{ ...auto(0, 'MOT-001', '2026-12-16T13:30:00.000Z'), id_auto: undefined, id_moto: 1 }]));
    api.getAbonos.and.returnValue(of([]));
    discarded$ = new Subject();
    closed$ = new Subject();
    connected$ = new Subject();
    navigate = jasmine.createSpy('navigate');
    http = { get: jasmine.createSpy('get').and.returnValue(EMPTY), post: jasmine.createSpy('post') };

    TestBed.configureTestingModule({
      declarations: [PlayaComponent],
      imports: [CommonModule, FormsModule],
      providers: [
        DatePipe,
        { provide: CurrentPlayaService, useValue: api },
        {
          provide: WebSocketService,
          useValue: fakeWebSocket({
            onVehicleDiscarded: () => discarded$, onPlayaClosed: () => closed$, getConnectionStatus: () => connected$,
          }),
        },
        { provide: LoginService, useValue: { getCurrentUser: () => null } },
        { provide: Router, useValue: { navigate } },
        { provide: HttpClient, useValue: http },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    });
    fixture = TestBed.createComponent(PlayaComponent);
    component = fixture.componentInstance;
    notify = spyOn(component, 'showNotification');
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    jasmine.clock().uninstall();
  });

  const text = () => (fixture.nativeElement as HTMLElement).textContent!;
  const button = (label: string) =>
    Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).find((b) => b.textContent!.trim().startsWith(label));
  const click = (label: string) => (button(label)!.click(), fixture.detectChanges());
  const plates = (rows: any[]) => rows.map((r) => r.placa);
  const row = (id: number) => component.placas.find((p) => p.id_auto === id);

  describe('days', () => {
    it('lists today first and folds the earlier days', () => {
      expect(plates(component.lectorRows().hoy)).toEqual(['MOT-001', 'HOY-001', 'PAG-005', 'HOY-002']);
      expect(text()).not.toContain('AYE-003');
      click('De días anteriores (2)');
      expect(text()).toContain('AYE-003');
      expect(text()).toContain('OLD-004');
    });

    it('finds a vehicle of an earlier day by its plate', () => {
      component.filtro = 'old004';
      fixture.detectChanges();
      expect(text()).toContain('OLD-004');
      expect(text()).not.toContain('HOY-001');
      expect(text()).not.toContain('No hay registros disponibles');
    });

    it('opens the ticket of a vehicle of an earlier day', () => {
      component.ticketCodeInput = 'PL17A4';
      component.submitTicketCode();
      expect(component.scannedVehicle.placa).toBe('OLD-004');
    });

    it('says the day only when it is not today', () => {
      expect(component.formatDiaHora('2026-12-16T13:00:00.000Z')).toBe('08:00 AM');
      expect(component.formatDiaHora('2026-12-16T04:59:00.000Z')).toBe('Ayer 11:59 PM');
      expect(component.formatDiaHora('2026-12-15T01:37:00.000Z')).toBe('14/12 08:37 PM');
    });

    it('moves on at midnight in Lima with the page open', () => {
      jasmine.clock().mockDate(new Date('2026-12-17T04:59:58.500Z'));
      jasmine.clock().tick(1000);
      expect(component.formatDiaHora('2026-12-16T13:00:00.000Z')).toBe('08:00 AM');
      api.getPlacas.calls.reset();
      jasmine.clock().tick(1000);
      expect(component.formatDiaHora('2026-12-16T13:00:00.000Z')).toBe('Ayer 08:00 AM');
      expect(api.getPlacas).toHaveBeenCalledTimes(1);
      expect(component.lectorRows().hoy).toEqual([]);
    });
  });

  describe('discard', () => {
    it('asks first, ignores a double click, then takes the row off the list', () => {
      api.discardVehicle.and.returnValue(of({ ...row(1), ...DISCARDED }));
      component.filtro = 'HOY-001';
      fixture.detectChanges();
      click('Descartar');
      click('Sí, descartar');
      expect(api.discardVehicle).not.toHaveBeenCalled();

      jasmine.clock().tick(600);
      click('Sí, descartar');
      expect(api.discardVehicle).toHaveBeenCalledTimes(1);
      expect(plates(component.lectorRows().hoy)).toEqual([]);
      expect(row(1).descartado_por).toBe('Ana');
    });

    it('reloads the list when the vehicle was closed on another screen', () => {
      api.discardVehicle.and.returnValue(throwError(() => ({ status: 409, error: { message: 'El vehículo ya salió' } })));
      api.getPlacas.calls.reset();
      component.discard(row(1));
      expect(notify).toHaveBeenCalledWith('El vehículo ya salió', 'error');
      expect(api.getPlacas).toHaveBeenCalledTimes(1);
      expect(component.discardingId).toBeNull();
    });

    it('is offered only for a vehicle inside', () => {
      expect([1, 2, 3].every((id) => component.canDiscard(row(id)))).toBeTrue();
      expect([5, 6].some((id) => component.canDiscard(row(id)))).toBeFalse();
    });

    it('shows who and when in the daily log, with nothing to print', () => {
      component.activeTab = 1;
      component.filtroRegistroDiario = 'DES-006';
      fixture.detectChanges();
      expect(text()).toContain('Descartado');
      expect(text()).toContain('por Ana, 09:30 AM');
      expect(text()).not.toContain('Pagado');
      expect(button('Ticket de venta')).toBeUndefined();
    });

    it('is not counted', () => {
      expect(component.contarVehiculosFinalizados()).toBe(1);
      expect(component.contarVehiculos()).toBe(6);
      expect(component.contarVehiculosActivos()).toBe(5);
      expect(component.calcularIngresosDia()).toBe('8.00');
    });

    it('says so when its ticket is scanned, and offers no charge', () => {
      component.ticketCodeInput = 'PL17A6';
      component.submitTicketCode();
      expect(notify).toHaveBeenCalledOnceWith('Vehículo descartado: DES-006', 'error');
      expect(component.scannedVehicle).toBeNull();
    });

    it('follows a discard made on another screen, closing its exit dialog', () => {
      component.ticketCodeInput = 'PL17A1';
      component.submitTicketCode();
      discarded$.next({ type: 'moto', vehicle: { ...component.placas.find((p) => p.id_moto === 1), ...DISCARDED } });
      expect(component.scannedVehicle).not.toBeNull();
      discarded$.next({ type: 'auto', vehicle: { ...row(1), ...DISCARDED } });
      expect(component.scannedVehicle).toBeNull();
      expect(plates(component.lectorRows().hoy)).toEqual(['PAG-005', 'HOY-002']);
    });

    it('explains a charge the server refused because of it', () => {
      spyOn(console, 'error');
      api.carroPagoTicketVenta.and.returnValue(
        throwError(() => ({ status: 409, error: { code: 'VEHICLE_DISCARDED', message: 'Vehículo descartado: no se puede cobrar' } }))
      );
      component.processPayment(row(1));
      expect(notify).toHaveBeenCalledOnceWith('Vehículo descartado: no se puede cobrar', 'error');
    });
  });

  describe('closed playa', () => {
    const toPlayas = [['/playas'], { state: { notice: 'El día se cerró. Inicia la playa para continuar.' } }];

    it('leaves on the event of its own playa only', () => {
      closed$.next({ id_playa: 18 });
      expect(navigate).not.toHaveBeenCalled();
      closed$.next({ id_playa: 17 });
      expect(navigate.calls.mostRecent().args).toEqual(toPlayas);
      expect(api.clearCurrentPlaya).toHaveBeenCalled();
    });

    it('waits for a charge on its way', () => {
      const payment = new Subject<any>();
      api.carroPagoTicketVenta.and.returnValue(payment);
      component.processPayment(row(1));
      closed$.next({ id_playa: 17 });
      expect(navigate).not.toHaveBeenCalled();
      payment.next({ total_pagar: 8, hora_salida: NOW.toISOString() });
      payment.complete();
      expect(row(1).total_pagar).toBe('8.00');
      expect(navigate).toHaveBeenCalledTimes(1);
    });

    it('finds out on reconnecting and on regaining the focus', () => {
      http.get.and.returnValue(of([{ id_playa: 17, estado: 'abierto' }]));
      connected$.next(true);
      window.dispatchEvent(new Event('focus'));
      expect(navigate).not.toHaveBeenCalled();
      http.get.and.returnValue(of([{ id_playa: 17, estado: 'cerrado' }]));
      window.dispatchEvent(new Event('focus'));
      expect(navigate).toHaveBeenCalledTimes(1);
      connected$.next(true);
      expect(navigate).toHaveBeenCalledTimes(2);
    });

    it('does not send away the cashier who is closing it', () => {
      http.post.and.returnValue(NEVER);
      component.Playa.estado = 'abierto';
      component.cerrarPlaya();
      closed$.next({ id_playa: 17 });
      expect(navigate).not.toHaveBeenCalled();
    });
  });
});

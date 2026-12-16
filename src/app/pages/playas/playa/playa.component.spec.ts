import { NO_ERRORS_SCHEMA } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { EMPTY, Subject, of, throwError } from 'rxjs';

import { PlayaComponent } from './playa.component';
import { CurrentPlayaService } from '../../../services/current-playa.service';
import { LoginService } from '../../../services/login.service';
import { WebSocketService } from '../../../services/websocket.service';

const HOUR = 3_600_000;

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
        { provide: WebSocketService, useValue: { leavePlayaRoom() {}, disconnect() {}, isConnected: () => false } },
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
      'No se encontró el vehículo de este ticket. Puede haberse cobrado otro día.',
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

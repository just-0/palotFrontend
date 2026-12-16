import {
  AfterViewInit,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  OnInit,
  QueryList,
  ViewChild,
  ViewChildren,
} from '@angular/core';
import { CurrentPlayaService } from '../../../services/current-playa.service';
import {
  WebSocketService,
  VehicleDetectedEvent,
} from '../../../services/websocket.service';
import { Router } from '@angular/router';
import { forkJoin, interval, of } from 'rxjs';
import { Subscription } from 'rxjs';
import { catchError, finalize } from 'rxjs/operators';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../../environments/environment';
import { LoginService } from '../../../services/login.service';
import { DatePipe } from '@angular/common';
import { jsPDFclient } from './utils/jsTicketPDF';
import { Auto, Moto } from '../../../services/auto.model';
import { computeFare } from './utils/fare';
import {
  Abono,
  AbonoRequest,
  AbonoTipo,
  AbonoVehiculo,
} from '../../../services/abono.model';
import {
  INVALID_PLATE_MESSAGE,
  cleanPlate,
  isValidPlate,
  plateKey,
  plateMatches,
} from '../../../utils/plate';
import { TicketCode, parseTicketCode } from '../../../utils/ticket-code';
import { ScanDetector } from '../../../utils/scan-detector';
import { LIMA_OFFSET, limaDay } from '../../../utils/lima-day';

interface Tab {
  name: string;
  /** `d` attribute of the tab icon (24x24 outline path). */
  iconPath: string;
  badge?: number;
}

/** What a row shows about a vehicle's stay; cached per vehicle (see stayOf). */
interface StayView {
  /** Time parked: so far for a vehicle inside, entry to exit once closed. */
  duration: string;
  /** Estimated amount so far; null once paid (the server's total is shown). */
  estimate: string | null;
}

/** What the "new abono" form holds. Dates are the browser's wall-clock time. */
interface AbonoForm {
  placa: string;
  tipo: AbonoTipo;
  vehiculo: AbonoVehiculo;
  nombre: string;
  telefono: string;
  monto: number | null;
  /** mensual: first day, "YYYY-MM-DD". */
  desde: string;
  /** mensual: last day, "YYYY-MM-DD". */
  hasta: string;
  /** Short passes: valid until this moment, "YYYY-MM-DDTHH:mm". */
  hastaHora: string;
}

/** A text field and its value just before a key was typed into it. */
interface FieldSnapshot {
  field: HTMLInputElement;
  value: string;
}

interface Notification {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
  timestamp: number;
}

@Component({
  selector: 'app-playa',
  templateUrl: './playa.component.html',
  styleUrl: './playa.component.css',
  standalone: false,
})
export class PlayaComponent implements OnInit, AfterViewInit, OnDestroy {
  constructor(
    private currentPlayaService: CurrentPlayaService,
    private webSocketService: WebSocketService,
    private router: Router,
    private http: HttpClient,
    private loginService: LoginService,
    private datePipe: DatePipe,
    private ngZone: NgZone
  ) {
    this.pdfClient = new jsPDFclient(this.datePipe);
  }

  Playa: any = null;
  public fechaHora: Date = new Date();
  private subscription: Subscription = new Subscription();
  private vehicleLoadSubscription?: Subscription;
  activeTab: number = 0;
  currentUser: any = null;

  // Modal para cerrar playa
  showCerrarPlayaModal = false;
  slidePosition = 0;
  isSliding = false;
  isCerrandoPlaya = false;
  private maxTravel = 0; // recorrido útil del slider, medido en runtime
  private slideStartX = 0;

  // PDF Client y Placa Manual
  pdfClient: jsPDFclient;
  placaManual: string = '';

  // Datos de vehículos
  placas: any[] = [];
  filtro: string = '';
  filtroRegistroDiario: string = '';
  plateImageBaseUrl = environment.plateImageBaseUrl;

  // Below Tailwind's `md` breakpoint the vehicle list is rendered as stacked
  // cards instead of a table. Only one of the two is ever in the DOM.
  isCompact = false;
  private compactQuery = window.matchMedia('(max-width: 767px)');
  private onCompactChange = (event: MediaQueryListEvent) => {
    this.ngZone.run(() => (this.isCompact = event.matches));
  };

  // The abonos list has eight columns: it is a table only where they fit on
  // one line each (1440px and up), and cards below that.
  isAbonosCompact = false;
  private abonosCompactQuery = window.matchMedia('(max-width: 1439px)');
  private onAbonosCompactChange = (event: MediaQueryListEvent) => {
    this.ngZone.run(() => (this.isAbonosCompact = event.matches));
  };

  // Clock used for the estimates of unpaid vehicles. It advances once a
  // minute, so the per-second header clock never changes a row's content.
  private estimateNow = Date.now();
  private stayCache = new WeakMap<
    object,
    { at: number; state: number; view: StayView }
  >();

  // Inline plate edit (the camera misreads). One row at a time: its plate
  // turns into an input; Enter or leaving the field saves, Esc cancels.
  /** Row being edited, as trackVehicle names it ("auto-12"), or null. */
  editingPlateId: string | null = null;
  plateDraft = '';
  /** Row whose new plate is on its way to the server, with that plate. */
  savingPlate: { id: string; value: string } | null = null;
  @ViewChildren('plateInput') private plateInputs!: QueryList<
    ElementRef<HTMLInputElement>
  >;

  // Exit by ticket: the cashier scans the entry ticket (or types its code)
  // and that vehicle opens in a dialog, where the charge is confirmed.
  ticketCodeInput = '';
  /** Vehicle shown in the exit dialog, or null when it is closed. */
  scannedVehicle: any = null;
  /** Row whose exit was confirmed in the dialog and is being processed. */
  chargingId: string | null = null;
  /** Ticket waiting for the list to be reloaded before it is looked up again. */
  private pendingTicket: TicketCode | null = null;
  private scanDetector = new ScanDetector<FieldSnapshot | null>();
  /** Field the cashier was in when the dialog opened; gets the focus back. */
  private fieldBeforeDialog: HTMLInputElement | null = null;
  @ViewChild('ticketDialog') private ticketDialog?: ElementRef<HTMLElement>;

  // "Descartar" (a wrong entry) takes two clicks, like "Anular" on an abono.
  /** Row whose "Descartar" is waiting for its confirmation click. */
  confirmingDiscardId: string | null = null;
  discardingId: string | null = null;
  private discardAskedAt = 0;

  /** Today in Lima; moves on at midnight with the page open. */
  private today = limaDay(Date.now());
  /** "De días anteriores" is folded until the cashier opens it. */
  showAnteriores = false;

  /** The playa is closed, so this screen is leaving (see leaveClosedPlaya). */
  private playaClosed = false;
  private chargesInFlight = 0;

  // Sistema de notificaciones mejorado
  notifications: Notification[] = [];
  private notificationIdCounter = 0;

  tabs: Tab[] = [
    {
      name: 'Lector de placas',
      iconPath: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z',
    },
    {
      name: 'Registro diario',
      iconPath:
        'M9 5H7a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2',
    },
    {
      name: 'Abonados',
      iconPath:
        'M10 6H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-5m-4 0V5a2 2 0 114 0v1m-4 0a2 2 0 104 0m-5 8a2 2 0 100-4 2 2 0 000 4zm0 0c1.306 0 2.417.835 2.83 2M9 14a3.001 3.001 0 00-2.83 2M15 11h3m-3 4h2',
    },
    {
      name: 'Boletas',
      iconPath:
        'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
    },
  ];

  /** Tabs actually shown; the Boletas tab only exists for playas that bill. */
  visibleTabs: Tab[] = this.tabs;

  // Tabs are addressed by index. Boletas stays last so that hiding it never
  // shifts the index of another tab.
  readonly ABONOS_TAB = 2;
  readonly BILLING_TAB = 3;

  // Abonados (subscriber passes) of this playa: non-cancelled, newest first.
  abonos: Abono[] = [];
  filtroAbonos = '';
  /** The list hides run-out passes unless "Todos" is chosen. */
  soloAbonosVigentes = true;
  abonoForm: AbonoForm = this.newAbonoForm('mensual', 'auto');
  savingAbono = false;
  /** Abono whose "Anular" is waiting for its confirmation click. */
  confirmingAbonoId: number | null = null;
  cancellingAbonoId: number | null = null;
  private abonosLoadSubscription?: Subscription;
  /** The mensual "Hasta" follows "Desde" until the cashier edits it. */
  private abonoHastaEdited = false;
  /**
   * Abonos valid right now, by plate key. Rebuilt when the list loads
   * and on the minute tick, so a pass that runs out stops marking its vehicle
   * without a reload. It is a display hint: the server decides at the exit.
   */
  private validAbonoByPlate = new Map<string, Abono>();
  /**
   * For each plate, the run-out abono that ended last. A vehicle still inside
   * after its abono ended owes only the time since then, and its estimate
   * has to say the same as the server will.
   */
  private expiredAbonoByPlate = new Map<string, Abono>();

  readonly abonoTipos: { value: AbonoTipo; label: string }[] = [
    { value: 'mensual', label: 'Mensual' },
    { value: 'dia', label: 'Por día' },
    { value: 'tarde', label: 'Por tarde' },
    { value: 'noche', label: 'Por noche' },
  ];

  ngOnInit(): void {
    this.Playa = this.currentPlayaService.getCurrentPlaya();
    this.currentUser = this.loginService.getCurrentUser();

    this.isCompact = this.compactQuery.matches;
    this.compactQuery.addEventListener('change', this.onCompactChange);
    this.isAbonosCompact = this.abonosCompactQuery.matches;
    this.abonosCompactQuery.addEventListener(
      'change',
      this.onAbonosCompactChange
    );

    if (!this.Playa || this.Playa === null) {
      setTimeout(() => {
        this.router.navigate(['/playas']);
      }, 100);
      return;
    }

    this.applyBillingVisibility();
    this.refreshPlayaConfig();
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('focus', this.onWindowFocus);
    // Outside the zone: an ordinary key must not cost a change detection.
    this.ngZone.runOutsideAngular(() =>
      document.addEventListener('keydown', this.onDocumentKeydown, true)
    );

    // Solo actualizar la hora cada segundo (sin polling de datos)
    this.subscription.add(
      interval(1000).subscribe(() => {
        this.fechaHora = new Date();
        const day = limaDay(this.fechaHora);
        if (day !== this.today) {
          this.today = day;
          this.loadVehicleData();
        }
      })
    );

    // Estimated amounts move forward once a minute.
    this.subscription.add(
      interval(60_000).subscribe(() => {
        // Also moves the estimates' clock forward.
        this.indexValidAbonos();
      })
    );

    // Cargar datos iniciales de vehículos (sin polling)
    this.loadVehicleData();
    this.loadAbonos();

    // Configurar WebSocket para recibir notificaciones en tiempo real
    this.setupWebSocket();
  }

  ngAfterViewInit(): void {
    // The plate input exists only while a row is being edited: when it
    // appears it takes the focus, with its text selected for retyping.
    this.subscription.add(
      this.plateInputs.changes.subscribe(
        (inputs: QueryList<ElementRef<HTMLInputElement>>) => {
          const input = inputs.first?.nativeElement;
          if (input && document.activeElement !== input) {
            input.focus();
            input.select();
          }
        }
      )
    );
  }

  ngOnDestroy() {
    this.subscription.unsubscribe();
    this.vehicleLoadSubscription?.unsubscribe();
    this.abonosLoadSubscription?.unsubscribe();
    this.compactQuery.removeEventListener('change', this.onCompactChange);
    this.abonosCompactQuery.removeEventListener(
      'change',
      this.onAbonosCompactChange
    );
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('focus', this.onWindowFocus);
    document.removeEventListener('keydown', this.onDocumentKeydown, true);

    // Desconectar WebSocket al salir del componente
    this.webSocketService.leavePlayaRoom();
    this.webSocketService.disconnect();
  }

  private onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') {
      this.ngZone.run(() => {
        this.refreshPlayaConfig();
        // Another cashier may have sold or cancelled a pass meanwhile.
        this.loadAbonos();
      });
    }
  };

  private onWindowFocus = (): void => {
    this.ngZone.run(() => this.refreshPlayaConfig());
  };

  /**
   * The playa kept in localStorage is a snapshot taken when the cashier
   * entered. Fares, tolerance and billing can be changed by an admin
   * afterwards, so the screen re-reads them instead of trusting the snapshot.
   * It is also how the screen learns that the playa was closed when it missed
   * the event, with the computer asleep or offline.
   * A failed request keeps the snapshot: the server still has the last word
   * on what gets charged.
   */
  private refreshPlayaConfig(): void {
    const id = this.Playa?.id_playa;
    if (id == null) return;

    this.subscription.add(
      this.http
        .get<any[]>(`${environment.apiBaseUrl}/playas`)
        .pipe(catchError(() => of(null)))
        .subscribe((playas) => {
          const fresh = Array.isArray(playas)
            ? playas.find((p) => p?.id_playa === id)
            : null;
          if (!fresh) return;

          this.Playa = { ...this.Playa, ...fresh };
          this.currentPlayaService.setCurrentPlaya(this.Playa);
          this.applyBillingVisibility();
          // Estimates are cached per tick; a new fare must not wait a minute.
          this.estimateNow = Date.now();

          if (fresh.estado === 'cerrado') this.onPlayaClosed();
        })
    );
  }

  private onPlayaClosed(): void {
    // This very screen is closing it, and says so itself (cerrarPlaya).
    if (this.isCerrandoPlaya) return;
    this.playaClosed = true;
    this.leaveClosedPlaya();
  }

  /** Back to the main screen, once no charge is waiting for its answer. */
  private leaveClosedPlaya(): void {
    if (!this.playaClosed || this.chargesInFlight > 0) return;
    if (this.subscription.closed) return; // the cashier already left
    this.currentPlayaService.clearCurrentPlaya();
    this.router.navigate(['/playas'], {
      state: { notice: 'El día se cerró. Inicia la playa para continuar.' },
    });
  }

  private applyBillingVisibility(): void {
    const billing = this.isFacturacionEnabled();
    this.visibleTabs = billing
      ? this.tabs
      : this.tabs.filter((_, i) => i !== this.BILLING_TAB);
    if (!billing && this.activeTab === this.BILLING_TAB) {
      this.activeTab = 1;
    }
  }

  salirPlaya() {
    // Limpiar la playa actual y regresar al dashboard
    this.currentPlayaService.clearCurrentPlaya();
    this.router.navigate(['/playas']);
  }

  // Métodos para cerrar playa
  openCerrarPlayaModal() {
    this.showCerrarPlayaModal = true;
    this.slidePosition = 0;
  }

  closeCerrarPlayaModal() {
    this.showCerrarPlayaModal = false;
    this.slidePosition = 0;
    this.isSliding = false;
  }

  // Método para calcular el porcentaje del deslizador
  getSlidePercentage(): number {
    if (!this.maxTravel) return 0;
    return Math.round((this.slidePosition / this.maxTravel) * 100);
  }

  // Slide to confirm: measures the track at drag start so it works at any
  // width, and confirms only when the knob reaches the end.
  // Pointer capture keeps the drag alive when the pointer leaves the knob,
  // so mouse and touch share one code path with no document listeners.
  startSlide(event: PointerEvent) {
    if (this.isCerrandoPlaya) return;
    event.preventDefault();

    // Travel = track width minus the knob and its 4px inset on each side.
    const knob = event.currentTarget as HTMLElement;
    const track = knob.parentElement;
    this.maxTravel = track
      ? Math.max(track.clientWidth - knob.offsetWidth - 8, 0)
      : 0;

    knob.setPointerCapture(event.pointerId);
    this.slideStartX = event.clientX;
    this.isSliding = true;
  }

  moveSlide(event: PointerEvent) {
    if (!this.isSliding) return;

    this.slidePosition = Math.min(
      Math.max(event.clientX - this.slideStartX, 0),
      this.maxTravel
    );

    // Reaching the end confirms; the knob stays there while the playa closes.
    if (this.maxTravel > 0 && this.slidePosition >= this.maxTravel - 2) {
      this.slidePosition = this.maxTravel;
      this.isSliding = false;
      this.cerrarPlaya();
    }
  }

  // Released before the end: the knob eases back to the start.
  endSlide() {
    if (!this.isSliding) return;
    this.isSliding = false;
    this.slidePosition = 0;
  }

  // The hint fades out over the first half of the travel.
  getSlideLabelOpacity(): number {
    return Math.max(1 - this.getSlidePercentage() / 50, 0);
  }

  cerrarPlaya() {
    if (this.isCerrandoPlaya) return;

    this.isCerrandoPlaya = true;

    const cerrarData = {
      usuarioCerro: this.currentUser?.nombre || this.currentUser?.id,
    };

    this.http
      .post(
        `${environment.apiBaseUrl}/playas/${this.Playa.id_playa}/cerrar`,
        cerrarData
      )
      .subscribe({
        next: (response: any) => {
          if (response.success) {
            this.showNotification('Playa cerrada exitosamente', 'success');
            this.closeCerrarPlayaModal();
            setTimeout(() => {
              this.salirPlaya();
            }, 1000);
          } else {
            this.showNotification(
              response.message || 'Error al cerrar la playa',
              'error'
            );
            this.isCerrandoPlaya = false;
            this.slidePosition = 0;
          }
        },
        error: (error) => {
          const errorMessage =
            error.error?.message || 'Error al cerrar la playa';
          this.showNotification(errorMessage, 'error');
          this.isCerrandoPlaya = false;
          this.slidePosition = 0;
          // It may be closed already (midnight, another screen).
          this.refreshPlayaConfig();
        },
      });
  }

  // Sistema de notificaciones mejorado - aparecen en cola
  showNotification(
    message: string,
    type: 'success' | 'error' | 'info' = 'info'
  ) {
    // Crear nueva notificación
    const newNotification: Notification = {
      id: ++this.notificationIdCounter,
      message,
      type,
      timestamp: Date.now(),
    };

    // Agregar a la cola de notificaciones
    this.notifications.push(newNotification);

    // Crear elemento DOM
    this.createNotificationElement(newNotification);

    // Auto-remover después de 4 segundos
    setTimeout(() => {
      this.removeNotification(newNotification.id);
    }, 4000);
  }

  private createNotificationElement(notification: Notification) {
    const element = document.createElement('div');
    element.id = `notification-${notification.id}`;

    // Calcular posición basada en notificaciones existentes
    const existingNotifications = document.querySelectorAll(
      '[id^="notification-"]'
    );
    const topPosition = 16 + existingNotifications.length * 80; // 16px inicial + 80px por cada notificación

    element.className = `fixed right-4 z-50 px-6 py-3 rounded-lg shadow-lg text-white font-medium transition-all duration-300 transform translate-x-full max-w-sm`;
    element.style.top = `${topPosition}px`;

    // Aplicar colores según el tipo
    if (notification.type === 'success') {
      element.className += ' bg-green-500';
    } else if (notification.type === 'error') {
      element.className += ' bg-red-500';
    } else {
      element.className += ' bg-blue-500';
    }

    // Agregar contenido con botón de cerrar
    element.innerHTML = `
      <div class="flex items-center justify-between">
        <span class="flex-1 pr-2">${notification.message}</span>
        <button onclick="this.parentElement.parentElement.style.transform='translateX(100%)'" 
                class="ml-2 text-white hover:text-gray-200 transition-colors flex-shrink-0">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
          </svg>
        </button>
      </div>
    `;

    document.body.appendChild(element);

    // Animar entrada
    setTimeout(() => {
      element.classList.remove('translate-x-full');
    }, 100);
  }

  private removeNotification(id: number) {
    // Remover de la lista
    this.notifications = this.notifications.filter((n) => n.id !== id);

    // Remover elemento DOM
    const element = document.getElementById(`notification-${id}`);
    if (element) {
      element.classList.add('translate-x-full');
      setTimeout(() => {
        if (element.parentNode) {
          element.parentNode.removeChild(element);
        }
        // Reposicionar notificaciones restantes
        this.repositionNotifications();
      }, 300);
    }
  }

  private repositionNotifications() {
    const existingNotifications = document.querySelectorAll(
      '[id^="notification-"]'
    );
    existingNotifications.forEach((element, index) => {
      const topPosition = 16 + index * 80;
      (element as HTMLElement).style.top = `${topPosition}px`;
    });
  }

  // Métodos para crear vehículos manuales con generación de PDF
  createManualCar() {
    if (!this.checkManualPlate()) return;

    this.currentPlayaService
      .createManualCar(this.placaManual, this.Playa.id_playa, new Date(), 1)
      .subscribe({
        next: (response: Auto) => {
          this.updateVehicleDataAfterCreation(response);
          this.pdfClient.generateTicketPDF(response, 1, this.Playa);
          this.placaManual = '';
          this.showNotification(
            'Ticket de auto generado exitosamente',
            'success'
          );
        },
        error: (error: any) => {
          this.showNotification(
            this.manualEntryErrorMessage(
              error,
              'Error al crear el registro del auto'
            ),
            'error'
          );
        },
      });
  }

  createManualMotorcycle() {
    if (!this.checkManualPlate()) return;

    this.currentPlayaService
      .createManualBike(this.placaManual, this.Playa.id_playa, new Date(), 1)
      .subscribe({
        next: (response: Moto) => {
          this.updateVehicleDataAfterCreation(response);
          this.pdfClient.generateTicketPDF(response, 1, this.Playa);
          this.placaManual = '';
          this.showNotification(
            'Ticket de moto generado exitosamente',
            'success'
          );
        },
        error: (error: any) => {
          this.showNotification(
            this.manualEntryErrorMessage(
              error,
              'Error al crear el registro de la moto'
            ),
            'error'
          );
        },
      });
  }

  /**
   * The plate may be typed any way (with or without the dash) and is stored
   * as typed. Only an empty or badly sized plate stops the entry, with the
   * alert this panel already uses.
   */
  private checkManualPlate(): boolean {
    if (isValidPlate(this.placaManual)) return true;

    this.pdfClient.errorMessage =
      plateKey(this.placaManual) === ''
        ? 'La placa no puede estar vacía'
        : INVALID_PLATE_MESSAGE;
    this.pdfClient.showAlert = true;

    setTimeout(() => {
      this.pdfClient.fadingOut = true;
      setTimeout(() => {
        this.pdfClient.showAlert = false;
        this.pdfClient.fadingOut = false;
        this.pdfClient.errorMessage = null;
      }, 1000);
    }, 5000);
    return false;
  }

  // The server refuses a manual entry while the playa is closed (409) or when
  // the plate is not valid (400, code INVALID_PLATE) and explains why in
  // Spanish; show that reason instead of the generic text.
  private manualEntryErrorMessage(error: any, fallback: string): string {
    const explained =
      error?.status === 409 || error?.error?.code === 'INVALID_PLATE';
    return explained && error.error?.message ? error.error.message : fallback;
  }

  // Métodos para cargar y gestionar datos de vehículos
  loadVehicleData() {
    // Autos and motos are requested in parallel but applied together, so the
    // result does not depend on which response arrives first. A failed request
    // keeps the rows already on screen (silent, to avoid flooding logs).
    this.vehicleLoadSubscription?.unsubscribe();
    this.vehicleLoadSubscription = forkJoin({
      autos: this.currentPlayaService
        .getPlacas()
        .pipe(catchError(() => of(null))),
      motos: this.currentPlayaService
        .getPlacasMotos()
        .pipe(catchError(() => of(null))),
    }).subscribe(({ autos, motos }) => {
      this.placas = [
        ...(autos ?? this.placas.filter((p) => !p.id_moto)),
        ...(motos ?? this.placas.filter((p) => p.id_moto)),
      ];
      this.estimateNow = Date.now();
      this.refreshScannedVehicle();
      this.resumePendingTicket(autos !== null && motos !== null);
    });
  }

  // Keeps each row's DOM when the list is reloaded or re-sorted.
  trackVehicle(_index: number, item: any): string {
    return item.id_moto ? `moto-${item.id_moto}` : `auto-${item.id_auto}`;
  }

  /**
   * Time parked and, for unpaid vehicles, the amount owed so far.
   *
   * The estimate applies the server's own rule (see utils/fare.ts) with this
   * playa's rate for the vehicle type and its tolerance. It is display only:
   * the server recomputes the amount when the payment is processed.
   *
   * Results are cached per vehicle until the minute clock advances or the
   * vehicle changes state, so change detection does not redo the maths.
   */
  stayOf(item: any): StayView {
    const cached = this.stayCache.get(item);
    if (
      cached &&
      cached.at === this.estimateNow &&
      cached.state === item.state
    ) {
      return cached.view;
    }

    const entrada = new Date(item.hora_entrada).getTime();
    const paid = item.state === 2;
    // A vehicle registered after the last tick has entered "after now".
    const until = Math.max(this.estimateNow, entrada);

    const tarifa = item.id_moto ? this.Playa?.tarifaMoto : this.Playa?.tarifaAuto;
    // A closed stay lasted from entry to exit; one still open, until now.
    const end = item.hora_salida ? new Date(item.hora_salida).getTime() : until;

    const view: StayView = {
      duration: this.formatDuration(end - entrada),
      estimate: paid
        ? null
        : computeFare(
            this.billableFrom(item),
            until,
            tarifa,
            this.Playa?.tolerancia
          ).toFixed(2),
    };

    this.stayCache.set(item, { at: this.estimateNow, state: item.state, view });
    return view;
  }

  /** "45 min", "2 h 15 min", "3 d 4 h": the two largest units, whole minutes. */
  private formatDuration(ms: number): string {
    const totalMinutes = Math.max(0, Math.floor(ms / 60_000));
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;

    if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
    if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
    return `${minutes} min`;
  }

  /** Vehicles that match the search, without the discarded ones. */
  private datosFiltrados(): any[] {
    const datosOrdenados = this.placas.sort((a, b) => {
      const fechaA = a.hora_entrada ? new Date(a.hora_entrada).getTime() : 0;
      const fechaB = b.hora_entrada ? new Date(b.hora_entrada).getTime() : 0;
      return fechaB - fechaA;
    });

    const vehiculos = datosOrdenados.filter((item) => !this.isDiscarded(item));
    if (!this.filtro) {
      return vehiculos;
    }

    // The plate is matched by its key: "v1s-209", "V1S209" and "v1s 209"
    // all find the same row.
    return vehiculos.filter(
      (item) =>
        plateMatches(item.placa, this.filtro) ||
        item.hora_entrada?.includes(this.filtro) ||
        (item.id_auto && item.id_auto.toString().includes(this.filtro)) ||
        (item.id_moto && item.id_moto.toString().includes(this.filtro))
    );
  }

  /**
   * The plate reader's two lists: entered today, and the rest. The rest are
   * vehicles still inside since an earlier day, plus those of them that left
   * today: a row must not vanish under the cashier who just charged it.
   */
  lectorRows(): { hoy: any[]; anteriores: any[] } {
    const hoy: any[] = [];
    const anteriores: any[] = [];
    for (const item of this.datosFiltrados()) {
      const list = limaDay(item.hora_entrada) < this.today ? anteriores : hoy;
      list.push(item);
    }
    return { hoy, anteriores };
  }

  // Formatear hora para mostrar en la tabla
  formatHora(date: string | undefined): string {
    return this.datePipe.transform(date, 'hh:mm a', LIMA_OFFSET) || '';
  }

  /** The time, with its day when that is not today: "Ayer 08:37 PM". */
  formatDiaHora(date: string): string {
    const hora = this.formatHora(date);
    const day = limaDay(date);
    if (!hora || day === this.today) return hora;
    if (day === limaDay(this.fechaHora, -1)) return `Ayer ${hora}`;
    return `${this.datePipe.transform(date, 'dd/MM', LIMA_OFFSET)} ${hora}`;
  }

  // Formatear fecha en español manualmente
  getFechaEnEspanol(): string {
    const diasSemana = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 
                   'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    
    const fecha = this.fechaHora;
    const diaSemana = diasSemana[fecha.getDay()];
    const dia = fecha.getDate();
    const mes = meses[fecha.getMonth()];
    const año = fecha.getFullYear();
    
    return `${diaSemana}, ${dia} de ${mes} de ${año}`;
  }

  // Convertir placa a mayúsculas en tiempo real
  onPlacaInput(event: any): void {
    const value = event.target.value.toUpperCase();
    this.placaManual = value;
    event.target.value = value;
  }

  // Leaving the field shows the plate as it will be stored: upper case, no
  // spaces, the dash wherever it was typed (never added, never removed).
  onPlacaBlur(): void {
    this.placaManual = cleanPlate(this.placaManual);
  }

  /** Plate of a vehicle row: shown as it is stored. */
  plateOf(item: any): string {
    return cleanPlate(item?.placa);
  }

  // ----- Inline plate edit -----

  /** Only a vehicle that is still inside can have its plate corrected. */
  canEditPlate(item: any): boolean {
    return this.isInside(item);
  }

  private isInside(item: any): boolean {
    return !!item && !item.hora_salida && item.state !== 2;
  }

  /** A wrong entry removed by a cashier: closed, but not a charge. */
  isDiscarded(item: any): boolean {
    return !!item?.descartado_en;
  }

  // ----- Discard a wrong entry -----

  canDiscard(item: any): boolean {
    return this.isInside(item);
  }

  askDiscard(item: any): void {
    this.confirmingDiscardId = this.trackVehicle(0, item);
    this.discardAskedAt = Date.now();
  }

  dismissDiscard(): void {
    this.confirmingDiscardId = null;
  }

  discard(item: any): void {
    if (this.discardingId !== null) return;
    // The confirmation appears under the pointer: a double click on
    // "Descartar" must not confirm it, because it cannot be undone.
    if (Date.now() - this.discardAskedAt < 500) return;

    this.discardingId = this.trackVehicle(0, item);
    this.currentPlayaService
      .discardVehicle(item)
      .pipe(
        finalize(() => {
          this.discardingId = null;
          this.confirmingDiscardId = null;
        })
      )
      .subscribe({
        next: (updated: any) => {
          this.applyDiscard(updated);
          this.showNotification(
            `Vehículo ${this.plateOf(updated)} descartado`,
            'success'
          );
        },
        error: (error: any) => {
          // 409: charged or discarded meanwhile on another screen.
          const closed = error?.status === 409;
          this.showNotification(
            closed && error.error?.message
              ? error.error.message
              : 'Error al descartar el vehículo',
            'error'
          );
          if (closed) this.loadVehicleData();
        },
      });
  }

  /** Takes a discarded vehicle off the list, here or from another screen. */
  private applyDiscard(updated: any): void {
    const row = this.placas.find((p) => this.isSameVehicle(p, updated));
    if (!row) return;
    row.state = updated.state;
    row.hora_salida = updated.hora_salida;
    row.descartado_por = updated.descartado_por;
    row.descartado_en = updated.descartado_en;

    // Nothing left to charge. A charge already sent gets its own answer.
    if (this.scannedVehicle === row && !this.isChargingScanned()) {
      this.closeTicketDialog();
      this.showNotification(this.discardedText(row), 'info');
    }
  }

  private discardedText(item: any): string {
    return `Vehículo descartado: ${this.plateOf(item)}`;
  }

  startPlateEdit(item: any): void {
    if (!this.canEditPlate(item) || this.savingPlate) return;
    this.plateDraft = this.plateOf(item);
    this.editingPlateId = this.trackVehicle(0, item);
  }

  onPlateDraftInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value.toUpperCase();
    this.plateDraft = value;
    input.value = value;
  }

  /** Esc: back to the plate as it was; nothing is sent. */
  cancelPlateEdit(item: any): void {
    if (this.editingPlateId !== this.trackVehicle(0, item)) return;
    this.editingPlateId = null;
    this.focusPlateButton(item);
  }

  /**
   * Enter or leaving the field. Removing the input makes the browser fire a
   * blur after Enter or Esc; by then no row is being edited and that second
   * call does nothing. Losing the focus to the exit dialog saves nothing
   * either: the cashier scanned a ticket, and is back in the field after it.
   */
  commitPlateEdit(item: any, viaKeyboard = false): void {
    const id = this.trackVehicle(0, item);
    if (this.editingPlateId !== id) return;
    if (!viaKeyboard && this.scannedVehicle) return;
    this.editingPlateId = null;
    if (viaKeyboard) this.focusPlateButton(item);

    const placa = cleanPlate(this.plateDraft);
    // Unchanged: nothing to send.
    if (placa === item.placa) return;

    if (!isValidPlate(placa)) {
      this.showNotification(INVALID_PLATE_MESSAGE, 'error');
      return;
    }

    // The row shows the new plate, dimmed, while the server decides; its own
    // plate is only replaced by the server's answer.
    this.savingPlate = { id, value: placa };
    this.currentPlayaService.updatePlate(item, placa).subscribe({
      next: (updated: any) => {
        this.savingPlate = null;
        this.applyPlateUpdate(item, updated);
      },
      error: (error: any) => {
        // The old plate is still on the row: dropping the pending one
        // restores it. The server says why in Spanish (400, 409).
        this.savingPlate = null;
        const explained = error?.status === 400 || error?.status === 409;
        this.showNotification(
          explained && error.error?.message
            ? error.error.message
            : 'Error al actualizar la placa',
          'error'
        );
        // Closed meanwhile on another screen: show the row as it is now.
        if (error?.error?.code === 'STAY_CLOSED') this.loadVehicleData();
      },
    });
  }

  /** The plate shown on a row: the one being saved, else the stored one. */
  shownPlate(item: any): string {
    return this.isSavingPlate(item)
      ? this.savingPlate!.value
      : this.plateOf(item);
  }

  isSavingPlate(item: any): boolean {
    return this.savingPlate?.id === this.trackVehicle(0, item);
  }

  /**
   * Copies a corrected plate (and its audit trail) onto the row. The row's
   * abonado state and estimate follow from the plate, so they are recomputed:
   * the new plate may match an abono, or stop matching one.
   */
  private applyPlateUpdate(row: any, updated: any): void {
    if (!row || !updated?.placa) return;
    row.placa = updated.placa;
    row.placa_original = updated.placa_original ?? null;
    row.placa_editada_por = updated.placa_editada_por ?? null;
    row.placa_editada_en = updated.placa_editada_en ?? null;
    // Estimates are cached per tick; this one must not wait a minute.
    this.estimateNow = Date.now();
  }

  // After Enter or Esc the keyboard focus goes back to the plate, not lost.
  private focusPlateButton(item: any): void {
    const id = this.trackVehicle(0, item);
    setTimeout(() => {
      document
        .querySelector<HTMLElement>(`[data-plate-id="${id}"]`)
        ?.focus();
    });
  }

  // Métodos para imprimir tickets y pagos
  printTicket(item: Auto, newState: number) {
    if (newState === 2) {
      // Estado 2: Usar datos ya almacenados para generar ticket de venta.
      // A paid row never goes through generateTicketPDF: that would ask the
      // server to set state 2, which only the payment flow may do.
      if (item.total_pagar == null) {
        this.showNotification(
          'Este vehículo no tiene un ticket de venta registrado',
          'error'
        );
        return;
      }
      this.pdfClient.generateTicketVentaPDF(item, this.Playa);
    } else {
      // Estados 0 y 1: Generar ticket normal
      this.pdfClient.generateTicketPDF(item, newState, this.Playa);
    }
  }

  printPago(item: Auto, newState: number) {
    this.pdfClient.generatePagoPDF(item, newState, this.Playa);
  }

  // Actualizar datos después de crear un vehículo manual
  private updateVehicleDataAfterCreation(newVehicle: Auto | Moto) {
    // Agregar el nuevo vehículo a la lista
    this.placas.unshift(newVehicle);
  }

  // Métodos para el registro diario
  datosRegistroDiarioFiltrados() {
    // Primero filtrar solo placas con estado 1 (PENDIENTE) o estado 2 (PAGADO/FINALIZADO)
    const placasConTicket = this.placas.filter(item => item.state === 1 || item.state === 2);
    
    const datosOrdenados = placasConTicket.sort((a, b) => {
      const fechaA = a.hora_entrada ? new Date(a.hora_entrada).getTime() : 0;
      const fechaB = b.hora_entrada ? new Date(b.hora_entrada).getTime() : 0;
      return fechaB - fechaA;
    });

    if (!this.filtroRegistroDiario) {
      return datosOrdenados;
    }

    return datosOrdenados.filter(
      (item) =>
        plateMatches(item.placa, this.filtroRegistroDiario) ||
        (item.id_auto &&
          item.id_auto.toString().includes(this.filtroRegistroDiario)) ||
        (item.id_moto &&
          item.id_moto.toString().includes(this.filtroRegistroDiario))
    );
  }

  // Métodos para estadísticas
  calcularIngresosDia(): string {
    const total = this.placas
      .filter((item) => item.state === 2)
      .reduce((sum, item) => sum + (parseFloat(item.total_pagar) || 0), 0);
    return total.toFixed(2);
  }

  contarVehiculosActivos(): number {
    return this.placas.filter((item) => item.state === 0 || item.state === 1)
      .length;
  }

  contarVehiculosFinalizados(): number {
    return this.placas.filter(
      (item) => item.state === 2 && !this.isDiscarded(item)
    ).length;
  }

  contarVehiculos(): number {
    return this.placas.filter((item) => !this.isDiscarded(item)).length;
  }

  // Método para reimprimir documentos (ticket, boleta o factura)
  reprintDocument(item: Auto | Moto) {
    this.showNotification('Buscando documento para reimprimir...', 'info');

    setTimeout(() => {
      try {
        this.pdfClient.generatePagoPDF(item, item.state, this.Playa);
        this.showNotification('Documento reimpreso exitosamente', 'success');
      } catch (error) {
        this.showNotification('Error al reimprimir el documento', 'error');
      }
    }, 500);
  }

  private setupWebSocket(): void {
    // With or without a camera: the other screens of the playa also send
    // events (closed, plate corrected, vehicle discarded).
    this.webSocketService.connect();

    // Unirse a la sala de la playa actual
    this.webSocketService.joinPlayaRoom(this.Playa.id_playa);

    // Escuchar eventos de vehículos detectados por cámaras
    this.subscription.add(
      this.webSocketService.onVehicleDetected().subscribe({
        next: (event: VehicleDetectedEvent) => {
          this.handleVehicleDetected(event);
        },
        error: (error) => {
          console.error('Error en WebSocket:', error);
        },
      })
    );

    // A plate corrected on another screen of this playa.
    this.subscription.add(
      this.webSocketService.onVehiclePlateUpdated().subscribe({
        next: (event) => {
          const vehicle = event?.vehicle;
          if (!vehicle || vehicle.id_playa !== this.Playa.id_playa) return;
          const row = this.placas.find((p) =>
            event.type === 'moto'
              ? p.id_moto === vehicle.id_moto
              : p.id_auto === vehicle.id_auto && !p.id_moto
          );
          this.applyPlateUpdate(row, vehicle);
        },
        error: () => {},
      })
    );

    // A wrong entry discarded on another screen of this playa.
    this.subscription.add(
      this.webSocketService.onVehicleDiscarded().subscribe({
        next: (event) => {
          if (event?.vehicle?.id_playa === this.Playa.id_playa) {
            this.applyDiscard(event.vehicle);
          }
        },
        error: () => {},
      })
    );

    // Closed at midnight or on another screen.
    this.subscription.add(
      this.webSocketService.onPlayaClosed().subscribe({
        next: (event) => {
          if (event?.id_playa === this.Playa.id_playa) this.onPlayaClosed();
        },
        error: () => {},
      })
    );

    // La foto de la placa llega un momento después del alta: actualizar la fila.
    this.subscription.add(
      this.webSocketService.onVehicleImageUpdated().subscribe({
        next: (data) => {
          const row = this.placas.find((p) => p.id_auto === data.id_auto);
          if (row) row.image = data.image;
        },
        error: () => {},
      })
    );

    // Events sent while this screen was offline or asleep are lost: after each
    // (re)connection, ask for the playa and its vehicles again.
    this.subscription.add(
      this.webSocketService.getConnectionStatus().subscribe((connected) => {
        if (!connected) return;
        this.refreshPlayaConfig();
        this.loadVehicleData();
      })
    );
  }

  /**
   * Verifica si la playa tiene una cámara configurada
   */
  private hasCameraConfigured(): boolean {
    return !!(this.Playa?.cam_url && this.Playa.cam_url.trim() !== '');
  }

  /**
   * Obtiene el estado de la cámara para mostrar en la UI
   */
  getCameraStatus(): { hasCamera: boolean; status: string; color: string } {
    const hasCamera = this.hasCameraConfigured();
    const isWebSocketConnected = this.webSocketService.isConnected();

    if (!hasCamera) {
      return {
        hasCamera: false,
        status: 'Sin cámara configurada - Solo registro manual',
        color: 'text-gray-500',
      };
    }

    if (isWebSocketConnected) {
      return {
        hasCamera: true,
        status: 'Cámara conectada - Detección automática activa',
        color: 'text-green-500',
      };
    }

    return {
      hasCamera: true,
      status: 'Cámara configurada - Conectando...',
      color: 'text-yellow-500',
    };
  }

  /**
   * Maneja la llegada de un nuevo vehículo detectado por cámara
   */
  private handleVehicleDetected(event: VehicleDetectedEvent): void {
    if (event.vehicle.id_playa !== this.Playa.id_playa) {
      return;
    }

    const newVehicle = {
      id_auto: event.vehicle.id_auto,
      id_playa: event.vehicle.id_playa,
      placa: event.vehicle.placa,
      hora_entrada: event.vehicle.hora_entrada,
      hora_salida: null,
      image: event.vehicle.image,
      state: event.vehicle.state,
      total_pagar: null,
    };

    const detectedPlate = plateKey(newVehicle.placa);
    const existingIndex = this.placas.findIndex(
      (p) =>
        p.id_auto === newVehicle.id_auto ||
        (plateKey(p.placa) === detectedPlate && p.state === 1)
    );

    if (existingIndex === -1) {
      this.placas.unshift(newVehicle);
      this.showNotification(
        `Nueva placa detectada: ${this.plateOf(newVehicle)}`,
        'success'
      );
    }
  }

  // ==========================================
  // NUEVAS FUNCIONES PARA MANEJO DE ESTADOS
  // ==========================================

  /**
   * Función auxiliar para comparar si dos vehículos son el mismo
   * Maneja tanto Auto como Moto de forma type-safe
   */
  private isSameVehicle(vehicle1: any, vehicle2: Auto | Moto): boolean {
    // Si ambos son autos
    if (vehicle1.id_auto && (vehicle2 as Auto).id_auto) {
      return vehicle1.id_auto === (vehicle2 as Auto).id_auto;
    }
    // Si ambos son motos
    if (vehicle1.id_moto && (vehicle2 as Moto).id_moto) {
      return vehicle1.id_moto === (vehicle2 as Moto).id_moto;
    }
    return false;
  }

  /**
   * Closes a stay: "Cobrar" and, for a vehicle covered by an abono,
   * "Registrar salida". Both call the same endpoint and the server decides
   * what happens: it may charge the stay, charge only the time after an
   * abono ran out, or close it with no charge. The screen shows what the
   * response says, whatever it expected.
   *
   * `onSettled` runs once the outcome is on screen: true when the server
   * answered, false when the request failed.
   */
  processPayment(
    item: Auto | Moto,
    onSettled?: (answered: boolean) => void
  ): void {
    const fechaHora = new Date();
    const totalHoras = this.calcularHorasEntreFechas(
      item.hora_entrada,
      fechaHora,
      this.Playa.tolerancia
    );
    const tarifa = (item as any).id_moto
      ? this.Playa.tarifaMoto
      : this.Playa.tarifaAuto;
    const montoTotal = totalHoras * tarifa;
    const placa = this.plateOf(item);
    const expectedAbono = !!this.abonoOf(item);

    // Determinar si es auto o moto y llamar al método correspondiente
    const paymentObservable = (item as any).id_auto
      ? this.currentPlayaService.carroPagoTicketVenta(
          item as Auto,
          2,
          fechaHora,
          montoTotal
        )
      : this.currentPlayaService.motoPagoTicketVenta(
          item as Moto,
          2,
          fechaHora,
          montoTotal
        );

    let answered = false;
    this.chargesInFlight += 1;
    const settled = () => {
      onSettled?.(answered);
      this.chargesInFlight -= 1;
      this.leaveClosedPlaya();
    };
    paymentObservable.pipe(finalize(settled)).subscribe({
      next: (response: any) => {
        answered = true;
        const index = this.placas.findIndex((p) => this.isSameVehicle(p, item));
        const row = index !== -1 ? (this.placas[index] as any) : null;

        // The screen and the server disagreed about the abono (sold, cancelled
        // or run out meanwhile): bring the list up to date.
        if (expectedAbono !== !!response?.abonado) this.loadAbonos();

        // Covered by an abono: only the exit was recorded. No ticket, no amount.
        if (response?.abonado) {
          if (row) {
            row.state = 2;
            row.total_pagar = null;
            row.hora_salida = response.hora_salida;
            row.ticket_id = null;
            row.id_abono = response.abono?.id_abono ?? -1;
          }
          this.showNotification(
            response.alreadyProcessed
              ? `La salida de ${placa} ya estaba registrada (abonado)`
              : `Salida registrada de ${placa}: abonado, sin cobro`,
            response.alreadyProcessed ? 'info' : 'success'
          );
          return;
        }

        // The server decides what was charged; montoTotal above is only the
        // browser's estimate and is never shown as the paid amount.
        if (response?.total_pagar == null) {
          this.loadVehicleData();
          this.showNotification(
            `El pago de ${placa} ya estaba registrado`,
            'info'
          );
          return;
        }

        const totalCobrado = Number(response.total_pagar).toFixed(2);

        if (row) {
          row.state = 2;
          row.total_pagar = totalCobrado;
          row.hora_salida = response.hora_salida;
          row.ticket_id = response.ticket_id ?? response.documentId;
          row.horas_cobradas = response.horas_cobradas;
          row.id_abono = null;
        }

        // The abono ran out during the stay: only the time after it is charged.
        if (response.abono_vencido) {
          const vencio =
            this.datePipe.transform(
              response.abono?.vigente_hasta ?? response.cobrado_desde,
              'dd/MM HH:mm'
            ) || '';
          this.showNotification(
            `El abono de ${placa} venció el ${vencio}. Cobrado desde entonces: S/. ${totalCobrado}`,
            'success'
          );
          return;
        }

        this.showNotification(
          `Pago procesado para ${placa}. Total: S/. ${totalCobrado}`,
          'success'
        );
      },
      error: (error: any) => {
        console.error('Error al procesar pago:', error);
        if (error?.error?.code === 'VEHICLE_DISCARDED') {
          this.showNotification(error.error.message, 'error');
          this.loadVehicleData();
          return;
        }
        this.showNotification('Error al procesar el pago', 'error');
      },
    });
  }

  // ----- Exit by ticket (barcode scanner or typed code) -----

  /**
   * Every key of the page goes through here before anything else sees it, so a
   * scan works wherever the focus is. Ordinary typing is only observed. When
   * an Enter completes a scan it goes no further (it must not submit a form,
   * save a plate or press a button) and the field that received the scanned
   * characters gets its text back.
   */
  private onDocumentKeydown = (event: KeyboardEvent): void => {
    // The browser's autofill sends keydown events with no key.
    if (!event.key) return;

    if (event.key === 'Escape' && this.scannedVehicle) {
      event.preventDefault();
      event.stopPropagation();
      this.ngZone.run(() => this.closeTicketDialog());
      return;
    }

    const field = event.target instanceof HTMLInputElement ? event.target : null;
    const scan = this.scanDetector.keydown(
      event.key,
      event.timeStamp,
      field && { field, value: field.value }
    );
    if (!scan) return;

    event.preventDefault();
    event.stopPropagation();
    this.ngZone.run(() => {
      if (scan.before) this.restoreField(scan.before);
      this.openTicket(scan.ticket);
    });
  };

  private restoreField({ field, value }: FieldSnapshot): void {
    if (field.value === value) return;
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /** Enter in the ticket code field, for a ticket the scanner cannot read. */
  submitTicketCode(): void {
    if (!this.ticketCodeInput.trim()) return;
    const ticket = parseTicketCode(this.ticketCodeInput);
    if (!ticket) {
      this.showNotification('Código de ticket no válido', 'error');
      return;
    }
    this.ticketCodeInput = '';
    this.openTicket(ticket);
  }

  /** Looks a ticket up and shows its vehicle. It never charges anything. */
  private openTicket(ticket: TicketCode): void {
    // Whatever this ticket turns out to be, the vehicle of the previous one
    // must not stay on screen ready to be charged.
    this.scannedVehicle = null;
    this.pendingTicket = null;

    if (ticket.idPlaya !== Number(this.Playa?.id_playa)) {
      this.showNotification('Este ticket es de otra playa', 'error');
      this.restoreFocusAfterDialog();
      return;
    }

    const vehicle = this.findByTicket(ticket);
    if (vehicle) {
      this.showTicketVehicle(vehicle);
      return;
    }

    // It may have been registered on another screen: reload once and look
    // again (resumePendingTicket).
    this.pendingTicket = ticket;
    this.loadVehicleData();
  }

  private findByTicket({ kind, id }: TicketCode): any {
    return this.placas.find((p) =>
      kind === 'moto' ? p.id_moto === id : p.id_auto === id && !p.id_moto
    );
  }

  /** The list was replaced: the dialog follows its vehicle's new row. */
  private refreshScannedVehicle(): void {
    if (!this.scannedVehicle) return;
    const id = this.trackVehicle(0, this.scannedVehicle);
    const row = this.placas.find((p) => this.trackVehicle(0, p) === id);
    // Closed meanwhile on another screen: there is nothing left to charge.
    this.scannedVehicle = row && this.isInside(row) ? row : null;
    if (!this.scannedVehicle) this.restoreFocusAfterDialog();
  }

  /** Runs after every load of the list; only acts if a ticket waits for it. */
  private resumePendingTicket(loaded: boolean): void {
    const ticket = this.pendingTicket;
    if (!ticket) return;
    this.pendingTicket = null;

    const vehicle = this.findByTicket(ticket);
    if (vehicle) {
      this.showTicketVehicle(vehicle);
      return;
    }
    this.showNotification(
      loaded
        ? 'No se encontró el vehículo de este ticket. Puede haberse cobrado o descartado otro día.'
        : 'No se pudo buscar el ticket: revisa la conexión y escanéalo otra vez',
      'error'
    );
    this.restoreFocusAfterDialog();
  }

  private showTicketVehicle(vehicle: any): void {
    if (this.isDiscarded(vehicle)) {
      this.showNotification(this.discardedText(vehicle), 'error');
      this.restoreFocusAfterDialog();
      return;
    }

    if (!this.isInside(vehicle)) {
      // A stay covered by an abono was closed without paying anything.
      const estado = vehicle.id_abono ? 'Salida ya registrada' : 'Ya pagado';
      const salida = vehicle.hora_salida
        ? `, salió a las ${this.formatHora(vehicle.hora_salida)}`
        : '';
      this.showNotification(
        `${estado}: ${this.plateOf(vehicle)}${salida}`,
        'info'
      );
      this.restoreFocusAfterDialog();
      return;
    }

    const active = document.activeElement;
    if (active instanceof HTMLInputElement) this.fieldBeforeDialog = active;
    this.scannedVehicle = vehicle;
    // The amount on screen is the one owed now, not at the last minute tick.
    this.estimateNow = Date.now();
    // The dialog itself takes the focus, never its charge button: a stray
    // Enter must not charge. It is also what moves it off that button when
    // another ticket is scanned.
    setTimeout(() => this.ticketDialog?.nativeElement.focus());
  }

  /** "Cancelar" and Esc. A charge already sent cannot be taken back. */
  closeTicketDialog(): void {
    if (this.isChargingScanned()) return;
    this.scannedVehicle = null;
    this.restoreFocusAfterDialog();
  }

  /** Back to the field the cashier was typing in, if it is still there. */
  private restoreFocusAfterDialog(): void {
    const field = this.fieldBeforeDialog;
    this.fieldBeforeDialog = null;
    if (field) setTimeout(() => field.focus());
  }

  isChargingScanned(): boolean {
    return (
      !!this.scannedVehicle &&
      this.chargingId === this.trackVehicle(0, this.scannedVehicle)
    );
  }

  /**
   * The dialog's confirmation: the same exit as the row's "Cobrar" or
   * "Registrar salida", followed by the sale ticket when something was
   * charged (the row's "Ticket de venta").
   */
  confirmScannedExit(): void {
    const vehicle = this.scannedVehicle;
    if (!vehicle || this.chargingId !== null) return;

    const id = this.trackVehicle(0, vehicle);
    this.chargingId = id;
    // A plate left half edited in this row is dropped: the stay is closing.
    if (this.editingPlateId === id) this.editingPlateId = null;

    this.processPayment(vehicle, (answered) => {
      this.chargingId = null;
      // After a failed request the dialog stays open to try again.
      if (!answered) return;

      // Another ticket may have been scanned meanwhile: leave its dialog open.
      const shown = this.scannedVehicle;
      if (shown && this.trackVehicle(0, shown) === id) this.closeTicketDialog();

      const row = this.placas.find((p) => this.trackVehicle(0, p) === id);
      if (row?.state === 2 && row.total_pagar != null) {
        this.printTicket(row, 2);
      }
    });
  }

  private calcularHorasEntreFechas(
    horaEntrada: string,
    salida: Date,
    tolerancia: number
  ): number {
    const entrada = new Date(horaEntrada);
    let diferenciaMs = salida.getTime() - entrada.getTime();
    const toleranciaMs = tolerancia * 60 * 1000;

    if (diferenciaMs > toleranciaMs) {
      diferenciaMs -= toleranciaMs;
    } else {
      diferenciaMs = 0;
    }

    const diferenciaHoras = diferenciaMs / (1000 * 60 * 60);
    let res = Math.ceil(diferenciaHoras);

    return res === 0 ? 1 : res;
  }

  /**
   * Billing is not wired to the invoicing service yet. Say so instead of
   * reporting a boleta or factura that was never issued.
   */
  generateBoleta(item: Auto | Moto): void {
    this.notifyBillingNotConnected('boleta', item);
  }

  generateFactura(item: Auto | Moto): void {
    this.notifyBillingNotConnected('factura', item);
  }

  private notifyBillingNotConnected(doc: string, item: Auto | Moto): void {
    this.showNotification(
      `No se emitió la ${doc} de ${this.plateOf(item)}: la facturación aún no está conectada`,
      'error'
    );
  }

  openPersonalizadoModal(item: Auto | Moto): void {
    this.notifyBillingNotConnected('boleta o factura', item);
  }

  /**
   * Función auxiliar para actualizar el estado de un vehículo
   */
  private updateVehicleState(item: Auto | Moto, newState: number): void {
    this.currentPlayaService.updateStatePlaca(item, newState).subscribe({
      next: (response: any) => {
        console.log(`Estado actualizado a ${newState}:`, response);

        // Actualizar estado local
        const index = this.placas.findIndex((p) => this.isSameVehicle(p, item));

        if (index !== -1) {
          this.placas[index].state = newState;
          this.placas[index].total_pagar =
            response.total_pagar || this.placas[index].total_pagar;
        }
      },
      error: (error: any) => {
        console.error('Error al actualizar estado:', error);
        this.showNotification('Error al actualizar el estado', 'error');
      },
    });
  }

  // ==========================================
  // ABONADOS (subscriber passes)
  // ==========================================

  loadAbonos(): void {
    const id = this.Playa?.id_playa;
    if (id == null) return;

    this.abonosLoadSubscription?.unsubscribe();
    this.abonosLoadSubscription = this.currentPlayaService
      .getAbonos(id)
      .pipe(catchError(() => of(null)))
      .subscribe((abonos) => {
        // A failed request keeps the list already on screen.
        if (!Array.isArray(abonos)) return;
        this.abonos = abonos;
        this.indexValidAbonos();
      });
  }

  private indexValidAbonos(): void {
    const now = Date.now();
    const valid = new Map<string, Abono>();
    const expired = new Map<string, Abono>();
    const endOf = (abono: Abono) => new Date(abono.vigente_hasta).getTime();

    for (const abono of this.abonos) {
      const plate = plateKey(abono.placa);
      const estado = this.abonoEstado(abono, now);
      if (estado === 'vigente') {
        valid.set(plate, abono);
      } else if (estado === 'vencido') {
        const other = expired.get(plate);
        if (!other || endOf(abono) > endOf(other)) expired.set(plate, abono);
      }
    }

    this.validAbonoByPlate = valid;
    this.expiredAbonoByPlate = expired;
    // Estimates are cached per tick; an abono change must not wait a minute.
    this.estimateNow = now;
  }

  /**
   * Where the charged time of a vehicle inside starts: its entry, or the end
   * of an abono that ran out during the stay (same rule as the server).
   */
  private billableFrom(item: any): string | number {
    const expired = this.expiredAbonoByPlate.get(plateKey(item.placa));
    if (!expired) return item.hora_entrada;
    const end = new Date(expired.vigente_hasta).getTime();
    return end > new Date(item.hora_entrada).getTime() ? end : item.hora_entrada;
  }

  /** The valid abono of a vehicle that is still inside, if its plate has one. */
  abonoOf(item: any): Abono | null {
    if (!item || item.state === 2) return null;
    return this.validAbonoByPlate.get(plateKey(item.placa)) ?? null;
  }

  /**
   * "Abonado" rows: a vehicle inside whose plate has a valid abono, or a
   * closed stay the server recorded as covered by one (id_abono).
   */
  isAbonado(item: any): boolean {
    return item?.state === 2 ? !!item.id_abono : !!this.abonoOf(item);
  }

  abonoEstado(
    abono: Abono,
    now: number = this.estimateNow
  ): 'vigente' | 'vencido' | 'por_iniciar' {
    if (now < new Date(abono.vigente_desde).getTime()) return 'por_iniciar';
    if (now > new Date(abono.vigente_hasta).getTime()) return 'vencido';
    return 'vigente';
  }

  abonoTipoLabel(tipo: string): string {
    return this.abonoTipos.find((t) => t.value === tipo)?.label ?? tipo;
  }

  /** Plate of an abono: shown as it was typed when it was sold. */
  abonoPlate(abono: Abono): string {
    return cleanPlate(abono.placa);
  }

  /** One line: a mensual shows its two days, a short pass its last moment. */
  abonoVigencia(abono: Abono): string {
    if (abono.tipo === 'mensual') {
      const desde = this.datePipe.transform(abono.vigente_desde, 'dd/MM/yy');
      const hasta = this.datePipe.transform(abono.vigente_hasta, 'dd/MM/yy');
      return `${desde} – ${hasta}`;
    }
    return `Hasta ${this.datePipe.transform(abono.vigente_hasta, 'dd/MM HH:mm')}`;
  }

  abonosFiltrados(): Abono[] {
    const query = this.filtroAbonos.trim();
    const text = query.toLowerCase();
    return this.abonos.filter(
      (abono) =>
        (!this.soloAbonosVigentes || this.abonoEstado(abono) !== 'vencido') &&
        (!query ||
          plateMatches(abono.placa, query) ||
          abono.nombre?.toLowerCase().includes(text))
    );
  }

  /** The one line shown when the list has nothing to show. */
  abonosEmptyText(): string {
    if (this.filtroAbonos.trim()) return 'Ningún abono coincide con la búsqueda';
    if (this.abonos.length === 0) {
      return 'Aún no hay abonados: registra el primero con el formulario';
    }
    return 'No hay abonos vigentes: elige "Todos" para ver los vencidos';
  }

  trackAbono(_index: number, abono: Abono): number {
    return abono.id_abono;
  }

  // ----- New abono form -----

  private newAbonoForm(tipo: AbonoTipo, vehiculo: AbonoVehiculo): AbonoForm {
    const now = new Date();
    const desde = this.toDateInput(now);
    return {
      placa: '',
      tipo,
      vehiculo,
      nombre: '',
      telefono: '',
      monto: null,
      desde,
      hasta: this.oneMonthAfter(desde),
      hastaHora: tipo === 'mensual' ? '' : this.defaultHastaHora(tipo, now),
    };
  }

  setAbonoTipo(tipo: AbonoTipo): void {
    if (this.abonoForm.tipo === tipo) return;
    this.abonoForm.tipo = tipo;
    // Each short pass has its own usual end; the cashier can still change it.
    if (tipo !== 'mensual') {
      this.abonoForm.hastaHora = this.defaultHastaHora(tipo, new Date());
    }
  }

  setAbonoVehiculo(vehiculo: AbonoVehiculo): void {
    this.abonoForm.vehiculo = vehiculo;
  }

  onAbonoPlacaInput(event: any): void {
    const value = event.target.value.toUpperCase();
    this.abonoForm.placa = value;
    event.target.value = value;
  }

  onAbonoPlacaBlur(): void {
    this.abonoForm.placa = cleanPlate(this.abonoForm.placa);
  }

  onAbonoDesdeChange(): void {
    if (!this.abonoHastaEdited && this.abonoForm.desde) {
      this.abonoForm.hasta = this.oneMonthAfter(this.abonoForm.desde);
    }
  }

  onAbonoHastaChange(): void {
    this.abonoHastaEdited = true;
  }

  /**
   * Usual end of a short pass sold now, as a datetime-local value:
   *   dia -> today 23:59, tarde -> today 19:00, noche -> the next 09:00.
   * Empty when that hour has already passed today, so the cashier has to
   * choose one. Mirrors AbonoService.defaultHasta in the backend.
   */
  private defaultHastaHora(tipo: AbonoTipo, now: Date): string {
    const end = new Date(now);
    if (tipo === 'dia') end.setHours(23, 59, 0, 0);
    else if (tipo === 'tarde') end.setHours(19, 0, 0, 0);
    else if (tipo === 'noche') {
      end.setHours(9, 0, 0, 0);
      if (end.getTime() <= now.getTime()) end.setDate(end.getDate() + 1);
    } else return '';
    return end.getTime() > now.getTime() ? this.toDateTimeInput(end) : '';
  }

  private toDateInput(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  private toDateTimeInput(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${this.toDateInput(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  /** Same day of the next month, or its last day ("2027-01-31" -> "2027-02-28"). */
  private oneMonthAfter(day: string): string {
    const [year, month, date] = day.split('-').map(Number);
    if (!year || !month || !date) return '';
    const lastDayOfNext = new Date(year, month + 1, 0).getDate();
    return this.toDateInput(
      new Date(year, month, Math.min(date, lastDayOfNext))
    );
  }

  submitAbono(): void {
    if (this.savingAbono) return;

    const form = this.abonoForm;
    const fail = (message: string) => this.showNotification(message, 'error');

    if (!isValidPlate(form.placa)) return fail(INVALID_PLATE_MESSAGE);

    const nombre = form.nombre.trim();
    if (!nombre) return fail('Ingresa el nombre del titular');

    const telefono = form.telefono.trim();
    if (telefono) {
      if (!/^\+?[0-9 ]+$/.test(telefono)) {
        return fail(
          'El teléfono solo puede tener números, espacios y un + al inicio'
        );
      }
      const digits = telefono.replace(/\D/g, '').length;
      if (digits < 6 || digits > 15) {
        return fail('El teléfono debe tener entre 6 y 15 dígitos');
      }
    }

    const monto = Number(form.monto);
    if (form.monto === null || (form.monto as any) === '' || isNaN(monto) || monto < 0) {
      return fail('Ingresa el monto del abono');
    }

    const body: AbonoRequest = {
      placa: form.placa,
      tipo: form.tipo,
      vehiculo: form.vehiculo,
      nombre,
      monto,
    };
    if (telefono) body.telefono = telefono;

    if (form.tipo === 'mensual') {
      if (!form.desde || !form.hasta) {
        return fail('Indica desde y hasta qué día es válido el abono');
      }
      if (form.hasta < form.desde) {
        return fail('"Hasta" no puede ser anterior a "Desde"');
      }
      body.vigente_desde = form.desde;
      body.vigente_hasta = form.hasta;
    } else {
      if (!form.hastaHora) {
        return fail('Indica hasta qué hora es válido el abono');
      }
      if (new Date(form.hastaHora).getTime() <= Date.now()) {
        return fail('Esa hora ya pasó: elige una hora futura');
      }
      body.vigente_hasta = form.hastaHora;
    }

    this.savingAbono = true;
    this.currentPlayaService
      .createAbono(this.Playa.id_playa, body)
      .subscribe({
        next: (abono: Abono) => {
          this.savingAbono = false;
          this.showNotification(
            `Abono registrado para ${this.abonoPlate(abono)}`,
            'success'
          );
          // The next sale is usually of the same kind.
          this.abonoForm = this.newAbonoForm(form.tipo, form.vehiculo);
          this.abonoHastaEdited = false;
          this.loadAbonos();
        },
        error: (error: any) => {
          this.savingAbono = false;
          fail(this.abonoErrorMessage(error));
          // An overlap means the list on screen is missing an abono.
          if (error?.status === 409) this.loadAbonos();
        },
      });
  }

  // The server explains a refusal in Spanish (400 validation, 409 overlap).
  private abonoErrorMessage(error: any): string {
    if ((error?.status === 400 || error?.status === 409) && error.error?.message) {
      return error.error.message;
    }
    return 'Error al registrar el abono';
  }

  // "Anular" takes two clicks: the first one only asks.
  askCancelAbono(abono: Abono): void {
    this.confirmingAbonoId = abono.id_abono;
  }

  dismissCancelAbono(): void {
    this.confirmingAbonoId = null;
  }

  cancelAbono(abono: Abono): void {
    if (this.cancellingAbonoId !== null) return;

    this.cancellingAbonoId = abono.id_abono;
    this.currentPlayaService.cancelAbono(abono.id_abono).subscribe({
      next: () => {
        this.cancellingAbonoId = null;
        this.confirmingAbonoId = null;
        this.abonos = this.abonos.filter((a) => a.id_abono !== abono.id_abono);
        this.indexValidAbonos();
        this.showNotification(
          `Abono de ${this.abonoPlate(abono)} anulado`,
          'success'
        );
        this.loadAbonos();
      },
      error: () => {
        this.cancellingAbonoId = null;
        this.confirmingAbonoId = null;
        this.showNotification('Error al anular el abono', 'error');
      },
    });
  }

  /**
   * Método auxiliar para verificar si la facturación está habilitada
   * Maneja diferentes tipos de datos (boolean, string, etc.)
   */
  isFacturacionEnabled(): boolean {
    const facturacion = this.Playa?.facturacion;

    // Manejar diferentes tipos de datos
    if (typeof facturacion === 'boolean') {
      return facturacion;
    }

    if (typeof facturacion === 'string') {
      return facturacion.toLowerCase() === 'true' || facturacion === '1';
    }

    if (typeof facturacion === 'number') {
      return facturacion === 1;
    }

    return false;
  }
}

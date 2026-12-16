import { Injectable } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import { Observable, BehaviorSubject } from 'rxjs';
import { environment } from '../../environments/environment';

export interface VehicleDetectedEvent {
  type: 'vehicle-entry';
  vehicle: {
    id_auto: number;
    id_playa: number;
    placa: string;
    hora_entrada: string;
    image?: string;
    state: number;
  };
  timestamp: string;
}

/** A cashier corrected the plate of a vehicle inside, or discarded it. */
export interface VehicleUpdatedEvent {
  type: 'auto' | 'moto';
  /** The updated Auto or Moto row. */
  vehicle: any;
  timestamp: string;
}

@Injectable({
  providedIn: 'root'
})
export class WebSocketService {
  private socket: Socket | null = null;
  private connectionStatus = new BehaviorSubject<boolean>(false);
  private currentPlayaId: number | null = null;

  constructor() {}

  /**
   * Conecta al servidor WebSocket
   */
  connect(): void {
    if (this.socket?.connected) {
      return;
    }

    try {
      // El servidor exige el JWT en el handshake (io.use).
      let token: string | null = null;
      try {
        token = localStorage.getItem('token');
      } catch (_) {
        token = null;
      }

      this.socket = io(environment.apiBaseUrl, {
        transports: ['websocket', 'polling'],
        timeout: 20000,
        forceNew: true,
        auth: { token },
      });

      this.socket.on('connect', () => {
        this.connectionStatus.next(true);
        
        // Si hay una playa seleccionada, unirse a su sala
        if (this.currentPlayaId) {
          this.joinPlayaRoom(this.currentPlayaId);
        }
      });

      this.socket.on('disconnect', () => {
        this.connectionStatus.next(false);
      });

      this.socket.on('connect_error', (error) => {
        this.connectionStatus.next(false);
      });

    } catch (error) {
      console.error('❌ Error al conectar WebSocket:', error);
      this.connectionStatus.next(false);
    }
  }

  /**
   * Desconecta del servidor WebSocket
   */
  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
      this.connectionStatus.next(false);
      this.currentPlayaId = null;
    }
  }

  /**
   * Se une a la sala de una playa específica para recibir notificaciones
   */
  joinPlayaRoom(playaId: number): void {
    if (!this.socket?.connected) {
      this.currentPlayaId = playaId;
      return;
    }

    this.currentPlayaId = playaId;
    this.socket.emit('join-playa', playaId);
  }

  /**
   * Sale de la sala actual de playa
   */
  leavePlayaRoom(): void {
    if (this.socket?.connected && this.currentPlayaId) {
      this.socket.emit('leave-playa', this.currentPlayaId);
    }
    this.currentPlayaId = null;
  }

  /**
   * Escucha eventos de vehículos detectados por cámaras
   */
  onVehicleDetected(): Observable<VehicleDetectedEvent> {
    return new Observable(observer => {
      if (!this.socket) {
        observer.error('WebSocket no conectado');
        return;
      }

      this.socket.on('vehicle-detected', (data: VehicleDetectedEvent) => {
        observer.next(data);
      });

      // Cleanup function
      return () => {
        if (this.socket) {
          this.socket.off('vehicle-detected');
        }
      };
    });
  }

  /**
   * A plate corrected on another screen of the same playa.
   */
  onVehiclePlateUpdated(): Observable<VehicleUpdatedEvent> {
    return new Observable(observer => {
      if (!this.socket) {
        observer.error('WebSocket no conectado');
        return;
      }
      this.socket.on('vehicle-plate-updated', (data: VehicleUpdatedEvent) => observer.next(data));
      return () => {
        if (this.socket) {
          this.socket.off('vehicle-plate-updated');
        }
      };
    });
  }

  /**
   * A wrong entry discarded on any screen of the same playa.
   */
  onVehicleDiscarded(): Observable<VehicleUpdatedEvent> {
    return this.on('vehicle-discarded');
  }

  /**
   * The playa was closed: at midnight, or by someone on any screen.
   */
  onPlayaClosed(): Observable<{ id_playa: number }> {
    return this.on('playa-closed');
  }

  private on<T>(event: string): Observable<T> {
    return new Observable(observer => {
      if (!this.socket) {
        observer.error('WebSocket no conectado');
        return;
      }
      this.socket.on(event, (data: T) => observer.next(data));
      return () => {
        if (this.socket) {
          this.socket.off(event);
        }
      };
    });
  }

  /**
   * Escucha cuando la foto de una placa ya se descargó (llega después del alta)
   */
  onVehicleImageUpdated(): Observable<{ id_auto: number; image: string; id_playa: number }> {
    return new Observable(observer => {
      if (!this.socket) {
        observer.error('WebSocket no conectado');
        return;
      }
      this.socket.on('vehicle-image-updated', (data: any) => observer.next(data));
      return () => {
        if (this.socket) {
          this.socket.off('vehicle-image-updated');
        }
      };
    });
  }

  /**
   * Obtiene el estado de conexión como Observable
   */
  getConnectionStatus(): Observable<boolean> {
    return this.connectionStatus.asObservable();
  }

  /**
   * Verifica si está conectado
   */
  isConnected(): boolean {
    return this.socket?.connected || false;
  }

  /**
   * Obtiene la playa actual
   */
  getCurrentPlayaId(): number | null {
    return this.currentPlayaId;
  }
}
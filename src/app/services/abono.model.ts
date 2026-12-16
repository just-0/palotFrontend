/** Pass types. The three short ones run from the sale until a set hour. */
export type AbonoTipo = 'mensual' | 'dia' | 'tarde' | 'noche';
export type AbonoVehiculo = 'auto' | 'moto';

/** Subscriber pass of one plate in one playa, as the API returns it. */
export interface Abono {
  id_abono: number;
  id_playa: number;
  /** Clean plate as it was typed; matched by its key (see utils/plate.ts). */
  placa: string;
  tipo: AbonoTipo;
  vehiculo: AbonoVehiculo;
  nombre: string;
  telefono: string | null;
  monto: number;
  vigente_desde: string;
  vigente_hasta: string;
  creado_por: string;
  creado_en: string;
  /** Computed by the server when the list was read. */
  vigente: boolean;
  estado: 'vigente' | 'vencido' | 'por_iniciar';
}

/** Body of POST /playas/:id/abonos. Dates are playa wall-clock time. */
export interface AbonoRequest {
  placa: string;
  tipo: AbonoTipo;
  vehiculo: AbonoVehiculo;
  nombre: string;
  telefono?: string;
  monto: number;
  /** mensual only: "YYYY-MM-DD". */
  vigente_desde?: string;
  /** mensual: "YYYY-MM-DD"; short passes: "YYYY-MM-DDTHH:mm". */
  vigente_hasta?: string;
}

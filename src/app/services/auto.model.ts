export interface Auto {
    id_auto: number;
    id_playa: number;
    placa: string;
    hora_entrada: string; // Almacena el timestamp como cadena
    hora_salida: string;  // Almacena el timestamp como cadena
    state: number;
    image?: string;        // Almacena la URL de la imagen
    total_pagar?: string;  // Total a pagar calculado
    ticket_id?: number;    // ID del ticket generado
    horas_cobradas?: number; // Horas cobradas por el servidor (solo tras el pago)
    id_abono?: number | null; // Abono que cubrió la estadía (cerrada sin cobro ni ticket)
    placa_original?: string | null; // Placa antes de la primera corrección manual
    placa_editada_por?: string | null;
    placa_editada_en?: string | null;
    descartado_por?: string | null; // Ingreso equivocado: quién lo descartó (cerrado sin cobro)
    descartado_en?: string | null;
  }
export interface Moto {
    id_moto: number;
    id_playa: number;
    placa: string;
    hora_entrada: string; // Almacena el timestamp como cadena
    hora_salida: string;  // Almacena el timestamp como cadena
    state: number;
    image?: string;        // Almacena la URL de la imagen
    total_pagar?: string;  // Total a pagar calculado
    ticket_id?: number;    // ID del ticket generado
    horas_cobradas?: number; // Horas cobradas por el servidor (solo tras el pago)
    id_abono?: number | null; // Abono que cubrió la estadía (cerrada sin cobro ni ticket)
    placa_original?: string | null; // Placa antes de la primera corrección manual
    placa_editada_por?: string | null;
    placa_editada_en?: string | null;
    descartado_por?: string | null; // Ingreso equivocado: quién lo descartó (cerrado sin cobro)
    descartado_en?: string | null;
  }
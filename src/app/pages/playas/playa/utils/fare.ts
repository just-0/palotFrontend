// Client-side mirror of VehicleService.computeHours / computeFare in
// palot-backend (src/services/VehicleService.js). Keep both in sync.
//
// It only feeds the on-screen estimate for vehicles that have not paid yet:
// the server computes the real amount, with its own clock, at payment time.

type Instant = string | number | Date;

/** Billable hours: tolerance is subtracted, the rest rounds up, minimum 1. */
export function computeHours(
  horaEntrada: Instant,
  horaSalida: Instant,
  toleranciaMin: unknown
): number {
  const entrada = new Date(horaEntrada).getTime();
  const salida = new Date(horaSalida).getTime();
  let difMs = salida - entrada;
  const tolMs = (parseInt(String(toleranciaMin)) || 0) * 60 * 1000;
  difMs = difMs > tolMs ? difMs - tolMs : 0;
  const horas = Math.ceil(difMs / (1000 * 60 * 60));
  return horas === 0 ? 1 : horas;
}

/** Billable hours times the hourly rate, rounded to cents. */
export function computeFare(
  horaEntrada: Instant,
  horaSalida: Instant,
  tarifa: unknown,
  toleranciaMin: unknown
): number {
  const horas = computeHours(horaEntrada, horaSalida, toleranciaMin);
  const rate = parseFloat(String(tarifa)) || 0;
  return Math.round(horas * rate * 100) / 100;
}

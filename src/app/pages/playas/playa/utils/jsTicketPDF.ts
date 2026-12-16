import { inject } from '@angular/core';
import { Auto } from '../../../../services/auto.model';
import jsPDF from 'jspdf';
import { DatePipe } from '@angular/common';
import { CurrentPlayaService } from '../../../../services/current-playa.service';
import numero2palabra from './numero2palabra';
import { Observable } from 'rxjs';
import { buildTicketCode } from '../../../../utils/ticket-code';
import { drawTicketBarcode } from './ticketBarcode';
export class jsPDFclient {
  constructor(private datePipe: DatePipe) {}
  private _servicioApi = inject(CurrentPlayaService);
  public totalHoras: number = 0;
  errorMessage: string | null = null;
  showAlert: boolean = false;
  fadingOut: boolean = false;
  public toPromise<T>(observable: Observable<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      observable.subscribe(resolve, reject);
    });
  }
  public generateTicketPDF(item: any, newState: number, playa: any) {
    this._servicioApi.updateStatePlaca(item, newState).subscribe(
      (response) => {
        // Estado actualizado correctamente
      },
      (error) => {
        this.errorMessage =
          'Error en la Base de Datos, informar del error inmediatamente.';
        this.showAlert = true;
        // Start fade-out after 5 seconds
        setTimeout(() => {
          this.fadingOut = true;
          setTimeout(() => {
            this.showAlert = false;
            this.fadingOut = false; // Reset fade-out state
            this.errorMessage = null; // Optionally clear the message
          }, 1000); // Match this duration with the CSS transition duration
        }, 10000); // Display alert for 5 seconds
      }
    );
    const doc = this.buildEntryTicket(item, playa);
    const pdfBlob = doc.output('blob');

    const pdfUrl = URL.createObjectURL(pdfBlob);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'absolute';
    iframe.style.width = '0px';
    iframe.style.height = '0px';
    iframe.style.border = 'none';
    iframe.src = pdfUrl;
    document.body.appendChild(iframe);

    iframe.onload = () => {
      iframe.contentWindow?.print();
      setTimeout(() => {
        document.body.removeChild(iframe);
      }, 10000);
    };

    item.state = newState;
  }

  /** Entry ticket; its barcode is what the cashier scans at the exit. */
  public buildEntryTicket(item: any, playa: any): jsPDF {
    const doc = new jsPDF({
      unit: 'mm',
      // The vehicle image, when there is one, pushes the rest 22 mm down.
      format: [79, item.img != null ? 107 : 85],
    });
    let vehiculo = 'id_moto' in item ? 'MOTOS' : 'VEHICULOS';
    let tarifa = 'id_moto' in item ? playa.tarifaMoto : playa.tarifaAuto;

    doc.setFontSize(15);
    doc.setFont('helvetica', 'bold');
    doc.text(
      'TICKET PLAYA',
      (doc.internal.pageSize.width - doc.getTextWidth('TICKET PLAYA')) / 2,
      7
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(
      'TARIFA HORA/FRACCION',
      (doc.internal.pageSize.width - doc.getTextWidth('TARIFA HORA/FRACCION')) /
        2,
      13
    );

    doc.text(
      `${vehiculo}: ${tarifa}`,
      (doc.internal.pageSize.width -
        doc.getTextWidth(`${vehiculo}: ${tarifa}`)) /
        2,
      17
    );
    doc.setFont('helvetica', 'bold');
    doc.text('ID:', 12, 24);
    doc.text(String(item.id_auto || item.id_moto), 45, 24);
    doc.text('PLACA:', 12, 29);
    doc.text(item.placa || 'Sin Placa', 45, 29);
    doc.text('HORA:', 12, 34);
    doc.text(
      this.datePipe.transform(item.hora_entrada, 'hh:mm a') || 'undefined',
      45,
      34
    );
    doc.text('FECHA:', 12, 39);
    doc.text(
      this.datePipe.transform(item.hora_entrada, 'dd-MM-yyyy') || 'undefined',
      45,
      39
    );
    let padding = 0;
    if (item.img != null) {
      doc.addImage(item.img || '', 'PNG', 20, 45, 40, 20); // Ajusta las coordenadas y el tamaño según sea necesario
      padding = 22;
    }

    doc.text(
      playa.direccion,
      (doc.internal.pageSize.width - doc.getTextWidth(playa.direccion)) / 2,
      70 - 22 + padding
    );
    doc.text('AREQUIPA-AREQUIPA-AREQUIPA', 10, 74 - 22 + padding);
    doc.setFontSize(12);
    doc.text('GRACIAS POR SU PREFERENCIA', 5, 80 - 22 + padding);

    drawTicketBarcode(
      doc,
      buildTicketCode({
        idPlaya: playa.id_playa,
        kind: item.id_moto ? 'moto' : 'auto',
        id: item.id_moto || item.id_auto,
      }),
      62 + padding
    );
    return doc;
  }

  public async generatePagoPDF(item: any, newState: number, playa: any) {
    let fechaHora = new Date();
    this.totalHoras = this.calcularHorasEntreFechas(
      item.hora_entrada,
      fechaHora,
      Number(playa.tolerancia) || 0
    );
    let tarifa = 'id_moto' in item ? playa.tarifaMoto : playa.tarifaAuto;
    // Browser estimate only; replaced below by what the server charged.
    let total = this.totalHoras * tarifa;
    let numBoleta: string = '';
    let ticketId: any = null;

    try {
      if ('id_auto' in item) {
        const response = await this.toPromise(
          this._servicioApi.carroPagoTicketVenta(
            item,
            newState,
            fechaHora,
            this.totalHoras * tarifa
          )
        );
        numBoleta = response.documentId;
        ticketId = response.ticket_id ?? response.documentId;
        if (response.total_pagar != null) total = Number(response.total_pagar);
        if (response.horas_cobradas != null)
          this.totalHoras = response.horas_cobradas;
        if (response.hora_salida) fechaHora = new Date(response.hora_salida);
      } else {
        const response = await this.toPromise(
          this._servicioApi.motoPagoTicketVenta(
            item,
            newState,
            fechaHora,
            this.totalHoras * tarifa
          )
        );
        numBoleta = response.documentId;
        ticketId = response.ticket_id ?? response.documentId;
        if (response.total_pagar != null) total = Number(response.total_pagar);
        if (response.horas_cobradas != null)
          this.totalHoras = response.horas_cobradas;
        if (response.hora_salida) fechaHora = new Date(response.hora_salida);
      }

      numBoleta = numBoleta ? numBoleta.toString().padStart(5, '0') : '00000';
    } catch (error) {
      this.errorMessage =
        'Error en la Base de Datos, informar del error inmediatamente.';
      this.showAlert = true;

      // Start fade-out after 5 seconds
      setTimeout(() => {
        this.fadingOut = true;
        setTimeout(() => {
          this.showAlert = false;
          this.fadingOut = false; // Reset fade-out state
          this.errorMessage = null; // Optionally clear the message
        }, 1000); // Match this duration with the CSS transition duration
      }, 10000); // Display alert for 5 seconds
      // No payment was recorded, so there is no sale ticket to print.
      return;
    }
    const N2W = this.convertAmountToWords(total);
    const doc = new jsPDF({
      unit: 'mm',
      format: [79, 100],
    });

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(
      'TICKET DE VENTA',
      (doc.internal.pageSize.width - doc.getTextWidth('TICKET DE VENTA')) / 2,
      20
    );
    doc.text(
      `OR002-${numBoleta}`,
      (doc.internal.pageSize.width - doc.getTextWidth(`OR002-${numBoleta}`)) /
        2,
      25
    );
    doc.text('TICKET: ', 3, 30);
    doc.text(`PLACA: ${item.placa}`, 3, 35);
    doc.text(
      `Fecha Entrada: ${
        this.datePipe.transform(item.hora_entrada, 'dd-MM-yyyy hh:mm a') ||
        'undefined'
      }`,
      3,
      40
    );

    //fechaHora | date:'dd/MM/yyyy'
    doc.text(
      `Fecha Salida: ${
        this.datePipe.transform(fechaHora, 'dd-MM-yyyy hh:mm a') || 'undefined'
      }`,
      3,
      45
    );
    doc.line(2, 48, 77, 48);
    doc.setFontSize(8);
    doc.text('CAN.', 3, 53);
    doc.text('ME.', 12, 53);
    doc.text('DESCRIPCIÓN', 18, 53);
    doc.text('PRECIO', 46, 53);
    doc.text('IMPORTE', 60, 53);
    doc.line(2, 54.5, 77, 54.5);
    doc.setFont('helvetica', 'normal');
    //const horaEntrada = '2024-08-07T07:00:00';
    //const horaSalida = new Date('2024-08-07T08:16:00');
    //const totalHoras = this.calcularHorasEntreFechas(horaEntrada,horaSalida,15)

    doc.text(String(this.totalHoras), 6, 57.5);

    doc.text('HR', 12, 57.5);
    doc.text('SERVICIO PLAYA', 18, 57.5);
    doc.text(String(Number(tarifa).toFixed(2)), 56.5, 57.5, { align: 'right' });
    doc.text(`${total.toFixed(2)}`, 73, 57.5, {
      align: 'right',
    });
    doc.line(2, 60.5, 77, 60.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6);

    doc.text(
      N2W,
      (doc.internal.pageSize.width - doc.getTextWidth(N2W)) / 2,
      64.5
    );
    doc.setFontSize(10);
    doc.text('TOTAL:', 40, 71);
    doc.text(`S./ ${total.toFixed(2)}`, 73, 71, {
      align: 'right',
    });

    doc.text(
      playa.direccion.toUpperCase(),
      (doc.internal.pageSize.width -
        doc.getTextWidth(playa.direccion.toUpperCase())) /
        2,
      78
    );
    doc.text(
      'AREQUIPA-AREQUIPA-AREQUIPA',
      (doc.internal.pageSize.width -
        doc.getTextWidth('AREQUIPA-AREQUIPA-AREQUIPA')) /
        2,
      82
    );
    doc.setFontSize(12);
    doc.text(
      'GRACIAS POR SU PREFERENCIA',
      (doc.internal.pageSize.width -
        doc.getTextWidth('GRACIAS POR SU PREFERENCIA')) /
        2,
      86
    );

    const pdfBlob = doc.output('blob');

    const pdfUrl = URL.createObjectURL(pdfBlob);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'absolute';
    iframe.style.width = '0px';
    iframe.style.height = '0px';
    iframe.style.border = 'none';
    iframe.src = pdfUrl;
    document.body.appendChild(iframe);

    iframe.onload = () => {
      iframe.contentWindow?.print();
      setTimeout(() => {
        document.body.removeChild(iframe);
      }, 10000);
    };

    // Mirror what the server recorded (a successful payment is always state 2).
    item.state = 2;
    item.total_pagar = total.toFixed(2);
    item.hora_salida = fechaHora;
    item.horas_cobradas = this.totalHoras;
    if (ticketId) item.ticket_id = ticketId;
  }

  public generateTicketVentaPDF(item: any, playa: any): void {
    // Usar datos ya almacenados en la base de datos
    const totalPagar = parseFloat(item.total_pagar) || 0;
    const tarifa = 'id_moto' in item ? playa.tarifaMoto : playa.tarifaAuto;
    // Hours the server charged when known (right after the payment); after a
    // reload they are not sent, so derive them from the stored amount.
    const totalHoras =
      item.horas_cobradas || Math.ceil(totalPagar / tarifa) || 1;
    const N2W = this.convertAmountToWords(totalPagar);

    // Obtener número de ticket desde la base de datos con formato profesional.
    // Without a ticket id print "S/N" (sin número), never an invented number.
    const ticketNumber = item.ticket_id
      ? item.ticket_id.toString().padStart(8, '0')
      : 'S/N';
    const serieTicket = `T001-${ticketNumber}`;

    const doc = new jsPDF({
      unit: 'mm',
      format: [79, 100],
    });

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(
      'TICKET DE VENTA',
      (doc.internal.pageSize.width - doc.getTextWidth('TICKET DE VENTA')) / 2,
      20
    );
    doc.text(
      serieTicket,
      (doc.internal.pageSize.width - doc.getTextWidth(serieTicket)) / 2,
      25
    );
    doc.text(`TICKET: ${ticketNumber}`, 3, 30);
    doc.text(`PLACA: ${item.placa}`, 3, 35);
    doc.text(
      `Fecha Entrada: ${
        this.datePipe.transform(item.hora_entrada, 'dd-MM-yyyy hh:mm a') ||
        'undefined'
      }`,
      3,
      40
    );

    // Usar hora_salida si existe, sino usar fecha actual
    const fechaSalida = item.hora_salida
      ? new Date(item.hora_salida)
      : new Date();
    doc.text(
      `Fecha Salida: ${
        this.datePipe.transform(fechaSalida, 'dd-MM-yyyy hh:mm a') ||
        'undefined'
      }`,
      3,
      45
    );
    doc.line(2, 48, 77, 48);
    doc.setFontSize(8);
    doc.text('CAN.', 3, 53);
    doc.text('ME.', 12, 53);
    doc.text('DESCRIPCIÓN', 18, 53);
    doc.text('PRECIO', 46, 53);
    doc.text('IMPORTE', 60, 53);
    doc.line(2, 54.5, 77, 54.5);
    doc.setFont('helvetica', 'normal');

    doc.text(String(totalHoras), 6, 57.5);
    doc.text('HR', 12, 57.5);
    doc.text('SERVICIO PLAYA', 18, 57.5);
    doc.text(String(Number(tarifa).toFixed(2)), 56.5, 57.5, { align: 'right' });
    doc.text(`${totalPagar.toFixed(2)}`, 73, 57.5, { align: 'right' });
    doc.line(2, 60.5, 77, 60.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6);

    doc.text(
      N2W,
      (doc.internal.pageSize.width - doc.getTextWidth(N2W)) / 2,
      64.5
    );
    doc.setFontSize(10);
    doc.text('TOTAL:', 40, 71);
    doc.text(`S./ ${totalPagar.toFixed(2)}`, 73, 71, { align: 'right' });

    doc.text(
      playa.direccion.toUpperCase(),
      (doc.internal.pageSize.width -
        doc.getTextWidth(playa.direccion.toUpperCase())) /
        2,
      78
    );
    doc.text(
      'AREQUIPA-AREQUIPA-AREQUIPA',
      (doc.internal.pageSize.width -
        doc.getTextWidth('AREQUIPA-AREQUIPA-AREQUIPA')) /
        2,
      82
    );
    doc.setFontSize(12);
    doc.text(
      'GRACIAS POR SU PREFERENCIA',
      (doc.internal.pageSize.width -
        doc.getTextWidth('GRACIAS POR SU PREFERENCIA')) /
        2,
      86
    );

    const pdfBlob = doc.output('blob');
    const pdfUrl = URL.createObjectURL(pdfBlob);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'absolute';
    iframe.style.width = '0px';
    iframe.style.height = '0px';
    iframe.style.border = 'none';
    iframe.src = pdfUrl;
    document.body.appendChild(iframe);

    iframe.onload = () => {
      iframe.contentWindow?.print();
      setTimeout(() => {
        document.body.removeChild(iframe);
      }, 10000);
    };
  }

  private calcularHorasEntreFechas(
    horaEntrada: string,
    salida: Date,
    tolerancia: any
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

    return res == 0 ? 1 : res;
  }
  private convertAmountToWords(amount: number): string {
    // Configura numeral-words para usar español
    const words = numero2palabra(String(amount));

    return `SON: ${words.toUpperCase()} CON ${this.getDecimalPart(
      amount
    )}/100 SOLES`;
  }
  private getDecimalPart(amount: number): string {
    // Obtiene la parte decimal del importe
    return Math.round((amount % 1) * 100)
      .toString()
      .padStart(2, '0');
  }
  public formatHora(date: string | undefined): string {
    return this.datePipe.transform(date, 'hh:mm a') || '';
  }
}

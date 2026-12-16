import { Injectable, OnInit } from '@angular/core';
import { HttpClient,HttpHeaders } from '@angular/common/http';
import { Observable } from 'rxjs';
import { query } from '@angular/animations';
import { Auto } from './auto.model';
import { Moto } from './auto.model';
import { environment } from '../../environments/environment';
import { Abono, AbonoRequest } from './abono.model';
import { cleanPlate } from '../utils/plate';
import * as $ from 'jquery';


@Injectable({
  providedIn: 'root'
})
export class CurrentPlayaService implements OnInit{
  private baseURL = environment.apiBaseUrl;
  private baseURLCAMERA = environment.cameraBaseUrl;
  CurrentPlaya: any = [];
  
  constructor(private _httpClient: HttpClient) {
    // Cargar la playa desde localStorage al inicializar el servicio
    const storedPlaya = localStorage.getItem('currentPlaya');
    if (storedPlaya) {
      this.CurrentPlaya = JSON.parse(storedPlaya);
    }
  }

  ngOnInit(): void {
    // Este método ya no es necesario, pero lo mantenemos por compatibilidad
  }

  public setCurrentPlaya(selectedPlaya: any): void {
    this.CurrentPlaya = selectedPlaya;
    localStorage.setItem('currentPlaya', JSON.stringify(this.CurrentPlaya));
  }

  public getCurrentPlaya(): any {
    const storedPlaya = localStorage.getItem('currentPlaya');
    if (storedPlaya) {
      this.CurrentPlaya = JSON.parse(storedPlaya);
    } else {
      this.CurrentPlaya = null;
    }
    //console.log('Current Playa:', this.CurrentPlaya);
    return this.CurrentPlaya;
  }

  public clearCurrentPlaya(): void {
    this.CurrentPlaya = null;
    localStorage.removeItem('currentPlaya');
  }
  public getPlacasMotos(): Observable<any[]>{
    const query = `${this.baseURL}/getPlacasMotos?idPlaya=${this.CurrentPlaya.id_playa}`;
    
    return this._httpClient.get<any[]>(query);
  }

  public getPlacas(): Observable<Auto[]>{
    const query = `${this.baseURL}/getPlacas?idPlaya=${this.CurrentPlaya.id_playa}`;
    
    return this._httpClient.get<Auto[]>(query);
  }

  public updateStatePlaca(placa :any, state: number){
    let id = 0;
    let query = "" ;
    if("id_auto" in placa){
      id = placa.id_auto;
      query = `${this.baseURL}/updateStateAuto/${id}`;
    }
    else {
      id = placa.id_moto;
      query = `${this.baseURL}/updateStateMoto/${id}`;
    }
 
    return this._httpClient.put<void>(query,{state});
  }
  public carroPagoTicketVenta(placa :Auto, state: number, fechaHora: Date, Monto: number){
    const horaEntrada = placa.hora_entrada;
    const horaSalida = fechaHora;
    const body = {
      id: placa.id_auto, 
      state,
      horaEntrada,
      horaSalida,
      Monto
    };
    const query = `${this.baseURL}/carroPagoTicketVenta`;
    return this._httpClient.put<any>(query, body);
  }
  public motoPagoTicketVenta(placa :any, state: number, fechaHora: Date, Monto: number){
    const horaEntrada = placa.hora_entrada;
    const horaSalida = fechaHora;
    const body = {
      id: placa.id_moto, 
      state,
      horaEntrada,
      horaSalida,
      Monto
    };
    
    const query = `${this.baseURL}/motoPagoTicketVenta`;
    return this._httpClient.put<any>(query, body);

  }
  public createManualCar(placa :string, id_playa: number, fechaHora: Date, state: number){
    const query = `${this.baseURL}/createManualCar`;
    const horaEntrada = fechaHora;
    const body = {
      placa: cleanPlate(placa),
      id_playa,
      horaEntrada,
      state,
    };
    
    return this._httpClient.put<Auto>(query, body);
  }
  public createManualBike(placa :string, id_playa: number, fechaHora: Date, state: number){
    const query = `${this.baseURL}/createManualBike`;
    const horaEntrada = fechaHora;
    const body = {
      placa: cleanPlate(placa),
      id_playa,
      horaEntrada,
      state,
    };

    return this._httpClient.put<Moto>(query, body);
  }
  // Corrects the plate of a vehicle that is still inside. The server cleans
  // and validates it and answers with the updated row.
  public updatePlate(vehicle: any, placa: string): Observable<Auto | Moto> {
    const path = vehicle.id_moto
      ? `motos/${vehicle.id_moto}`
      : `autos/${vehicle.id_auto}`;
    return this._httpClient.patch<Auto | Moto>(
      `${this.baseURL}/${path}/placa`,
      { placa: cleanPlate(placa) }
    );
  }

  // Removes a wrong entry of a vehicle still inside, with no charge. Answers
  // with the row: who discarded it and when stay on record.
  public discardVehicle(vehicle: any): Observable<Auto | Moto> {
    const path = vehicle.id_moto
      ? `motos/${vehicle.id_moto}`
      : `autos/${vehicle.id_auto}`;
    return this._httpClient.post<Auto | Moto>(
      `${this.baseURL}/${path}/descartar`,
      {}
    );
  }

  // Abonos (subscriber passes) of a playa: non-cancelled ones, newest first.
  public getAbonos(idPlaya: number): Observable<Abono[]> {
    return this._httpClient.get<Abono[]>(`${this.baseURL}/playas/${idPlaya}/abonos`);
  }

  public createAbono(idPlaya: number, body: AbonoRequest): Observable<Abono> {
    return this._httpClient.post<Abono>(
      `${this.baseURL}/playas/${idPlaya}/abonos`,
      { ...body, placa: cleanPlate(body.placa) }
    );
  }

  public cancelAbono(idAbono: number): Observable<any> {
    return this._httpClient.delete<any>(`${this.baseURL}/abonos/${idAbono}`);
  }

  public getBoletas(): Observable<any[]>{
    const query = `${this.baseURL}/getBoletas?id_playa=${this.CurrentPlaya.id_playa}`;
   
    return this._httpClient.get<any[]>(query);
  }
  public getPlacasCameras(): Observable<any> {
    
    const url = `${this.baseURL}/api/ISAPI/Traffic/channels/1/vehicleDetect/plates?id_playa=${this.CurrentPlaya.id_playa}`;
  
    return this._httpClient.get(url);
  }

}

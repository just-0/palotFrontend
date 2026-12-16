
import { Component, OnInit, inject } from '@angular/core';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { ShowPlayasService } from '../../../services/show-playas.service';
import { Router } from '@angular/router';
import { CurrentPlayaService } from '../../../services/current-playa.service';
import { LoginService } from '../../../services/login.service';
import { environment } from '../../../../environments/environment';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { limaDay } from '../../../utils/lima-day';

const PLAYA_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PLAYA_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

@Component({
    selector: 'app-show-playas',
    templateUrl: './show-playas.component.html',
    styleUrl: './show-playas.component.css',
    standalone: false
})
export class ShowPlayasComponent implements OnInit {
  playas: any[] = []; // Array para almacenar los datos de las playas
  selectedPlaya: any = null;
  isLoadingPlayas = true; // Estado de carga de playas
  /** Why the cashier was sent here (the day was closed); empty otherwise. */
  notice = '';
  
  // Modal para crear/editar playa
  showPlayaModal = false;
  playaForm: FormGroup;
  isLoading = false;
  currentUser: any = null;
  editingPlaya: any = null;

  // Playa photo, held in the form until the playa itself is saved
  selectedImageFile: File | null = null;
  imagePreviewUrl: string | null = null;
  removeExistingImage = false;
  imageError = '';
  
  // Modal para eliminar playa
  showDeleteModal = false;
  playaToDelete: any = null;
  deleteConfirmationText = '';
  isDeletingPlaya = false;
  
  constructor(
    private showPlayasService: ShowPlayasService, 
    private currentPlayaService: CurrentPlayaService, 
    private router: Router,
    private fb: FormBuilder,
    private http: HttpClient,
    private loginService: LoginService
  ) {
    // Only for the navigation that brought it, not when coming "back" here.
    const navigation = this.router.getCurrentNavigation();
    if (navigation?.trigger === 'imperative') {
      this.notice = navigation.extras.state?.['notice'] ?? '';
    }

    this.playaForm = this.fb.group({
      nombre: ['', Validators.required],
      direccion: [''],
      tarifaAuto: ['', [Validators.required, Validators.min(0)]],
      tarifaMoto: ['', [Validators.required, Validators.min(0)]],
      tolerancia: ['', [Validators.required, Validators.min(0), Validators.pattern(/^\d+$/)]], // Tolerancia en minutos (obligatorio, entero)
      facturacion: [false], // Campo para facturación SUNAT
      cam_url: [''], // URL de la cámara
      cam_user: [''], // Usuario de la cámara
      cam_password: [''], // Contraseña de la cámara
      cam_token: [''] // Token que la cámara envía para autenticarse (solo lectura)
    });
  }

  // URL exacta que se configura en la cámara Hikvision para el push ANPR.
  get camConfigUrl(): string {
    const token = this.playaForm.get('cam_token')?.value;
    if (!token) return '';
    return `${environment.apiBaseUrl}/vehicle-detection?token=${token}`;
  }

  // Stored photos are paths on the API server (/uploads/playas/...).
  playaImageUrl(playa: any): string | null {
    return playa?.image ? environment.apiBaseUrl + playa.image : null;
  }

  onImageSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // lets the same file be picked again after "Quitar"
    if (!file) return;

    if (!PLAYA_IMAGE_TYPES.includes(file.type)) {
      this.imageError = 'Usa una imagen JPG, PNG o WebP';
      return;
    }
    if (file.size > PLAYA_IMAGE_MAX_BYTES) {
      this.imageError = 'La imagen supera los 5 MB';
      return;
    }

    this.clearImagePreview();
    this.imageError = '';
    this.selectedImageFile = file;
    this.removeExistingImage = false;
    this.imagePreviewUrl = URL.createObjectURL(file);
  }

  removeImage(): void {
    this.clearImagePreview();
    this.imageError = '';
    this.selectedImageFile = null;
    this.removeExistingImage = !!this.editingPlaya?.image;
  }

  private clearImagePreview(): void {
    if (this.imagePreviewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(this.imagePreviewUrl);
    }
    this.imagePreviewUrl = null;
  }

  private resetImageState(playa: any = null): void {
    this.clearImagePreview();
    this.selectedImageFile = null;
    this.removeExistingImage = false;
    this.imageError = '';
    this.imagePreviewUrl = this.playaImageUrl(playa);
  }

  // Uploads or removes the photo once the playa exists. Emits the stored
  // path, null when removed, or undefined when there was nothing to change.
  // A photo failure never undoes the playa save; it is reported instead.
  private saveImageChange(playaId: number): Observable<string | null | undefined> {
    const url = `${environment.apiBaseUrl}/playas/${playaId}/image`;
    let request: Observable<any>;

    if (this.selectedImageFile) {
      // The file is the request body; HttpClient sends its own type header.
      request = this.http.put(url, this.selectedImageFile);
    } else if (this.removeExistingImage) {
      request = this.http.delete(url);
    } else {
      return of(undefined);
    }

    return request.pipe(
      map((res: any) => res?.image ?? null),
      catchError((error) => {
        const reason = error.error?.message || 'no se pudo guardar la foto';
        this.showNotification(`La playa se guardó, pero ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`, 'error');
        return of(undefined);
      })
    );
  }

  toggleFacturacion(): void {
    const control = this.playaForm.get('facturacion');
    control?.setValue(!control.value);
    control?.markAsDirty();
  }

  get facturacionOn(): boolean {
    return !!this.playaForm.get('facturacion')?.value;
  }

  copyToClipboard(text: string): void {
    if (!text) return;
    navigator.clipboard?.writeText(text).then(
      () => this.showNotification('Copiado al portapapeles', 'success'),
      () => this.showNotification('No se pudo copiar', 'error')
    );
  }

  regenerateCamToken(): void {
    if (!this.editingPlaya) return;
    this.http
      .post(`${environment.apiBaseUrl}/playas/${this.editingPlaya.id_playa}/regenerate-cam-token`, {})
      .subscribe({
        next: (res: any) => {
          if (res.success && res.cam_token) {
            this.playaForm.patchValue({ cam_token: res.cam_token });
            this.editingPlaya.cam_token = res.cam_token;
            this.showNotification('Token regenerado. Actualiza la cámara con la nueva URL.', 'success');
          }
        },
        error: () => this.showNotification('Error al regenerar el token', 'error'),
      });
  }
  ngOnInit(): void {
    this.currentUser = this.loginService.getCurrentUser();
    this.loadPlayas();
  }

  loadPlayas() {
    this.isLoadingPlayas = true;
    this.showPlayasService.getPlayas().subscribe(
      data => {
        this.playas = data || [];
        this.isLoadingPlayas = false;
      },
      error => {
        console.error('Error al cargar playas:', error);
        this.playas = [];
        this.isLoadingPlayas = false;
      }
    );
  }


  abrirPlaya(selectedPlaya: any){
    const abrirData = {
      usuarioAbrio: this.currentUser?.nombre || this.currentUser?.id
    };

    this.http.post(`${environment.apiBaseUrl}/playas/${selectedPlaya.id_playa}/abrir`, abrirData)
      .subscribe({
        next: (response: any) => {
          if (response.success) {
            this.loadPlayas();
            
            const playaActualizada = { ...selectedPlaya, estado: 'abierto' };
            this.currentPlayaService.setCurrentPlaya(playaActualizada);
            
            this.router.navigate(['/playa', selectedPlaya.nombre]);
          } else {
            this.showNotification(response.message || 'Error al abrir la playa', 'error');
          }
        },
        error: (error) => {
          const errorMessage = error.error?.message || 'Error al abrir la playa';
          this.showNotification(errorMessage, 'error');
        }
      });
  }

  // Mostrar notificaciones sin bloquear la página
  showNotification(message: string, type: 'success' | 'error' | 'info' = 'info') {
    // Crear elemento de notificación
    const notification = document.createElement('div');
    notification.className = `fixed top-4 right-4 z-50 px-6 py-3 rounded-lg shadow-lg text-white font-medium transition-all duration-300 transform translate-x-full`;
    
    // Aplicar colores según el tipo
    if (type === 'success') {
      notification.className += ' bg-green-500';
    } else if (type === 'error') {
      notification.className += ' bg-red-500';
    } else {
      notification.className += ' bg-blue-500';
    }
    
    notification.textContent = message;
    document.body.appendChild(notification);
    
    // Animar entrada
    setTimeout(() => {
      notification.classList.remove('translate-x-full');
    }, 100);
    
    // Remover después de 3 segundos
    setTimeout(() => {
      notification.classList.add('translate-x-full');
      setTimeout(() => {
        document.body.removeChild(notification);
      }, 300);
    }, 3000);
  }

  // Métodos para el modal de crear/editar playa
  openCreatePlayaModal() {
    if (this.currentUser?.tipo !== 'admin') {
      alert('Solo los administradores pueden crear playas');
      return;
    }
    this.editingPlaya = null;
    this.playaForm.reset();
    this.resetImageState();
    this.showPlayaModal = true;
  }

  openEditPlayaModal(playa: any) {
    if (this.currentUser?.tipo !== 'admin') {
      alert('Solo los administradores pueden editar playas');
      return;
    }
    this.editingPlaya = playa;
    this.playaForm.patchValue({
      nombre: playa.nombre,
      direccion: playa.direccion || '',
      tarifaAuto: playa.tarifaAuto || '',
      tarifaMoto: playa.tarifaMoto || '',
      tolerancia: playa.tolerancia || '',
      facturacion: playa.facturacion || false,
      cam_url: playa.cam_url || '',
      cam_user: playa.cam_user || '',
      cam_password: '', // no se precarga (write-only); vacío = no cambiar
      cam_token: playa.cam_token || ''
    });
    this.resetImageState(playa);
    this.showPlayaModal = true;
  }

  closePlayaModal() {
    this.showPlayaModal = false;
    this.editingPlaya = null;
    this.playaForm.reset();
    this.resetImageState();
  }

  createPlaya() {
    if (!this.playaForm.valid) return;

    this.isLoading = true;
    
    if (this.editingPlaya) {
      // Actualizar playa existente
      const formData = {
        ...this.playaForm.value
      };

      this.http.put(`${environment.apiBaseUrl}/playas/${this.editingPlaya.id_playa}`, formData)
        .subscribe({
          next: (response: any) => {
            if (response.success) {
              this.saveImageChange(this.editingPlaya.id_playa).subscribe(() => {
                this.loadPlayas(); // Recargar la lista
                this.closePlayaModal();
                this.isLoading = false;
              });
              return;
            }
            alert(response.message || 'Error al actualizar la playa');
            this.isLoading = false;
          },
          error: (error) => {
            console.error('Error updating playa:', error);
            const errorMessage = error.error?.message || 'Error al actualizar la playa';
            alert(errorMessage);
            this.isLoading = false;
          }
        });
    } else {
      // Crear nueva playa
      const formData = {
        ...this.playaForm.value,
        nombre_admin: this.currentUser.id // Usar el ID del usuario actual
      };

      this.http.post(`${environment.apiBaseUrl}/playas`, formData)
        .subscribe({
          next: (response: any) => {
            if (response.success) {
              this.saveImageChange(response.data?.id_playa).subscribe((image) => {
                if (image !== undefined && response.data) response.data.image = image;
                this.loadPlayas(); // Recargar la lista
                // Si tiene cámara, reabrir en edición para mostrar el token y la
                // URL que hay que configurar en la Hikvision.
                if (response.data?.cam_token) {
                  this.openEditPlayaModal(response.data);
                  this.showNotification('Playa creada. Configura la cámara con la URL de abajo.', 'success');
                } else {
                  this.closePlayaModal();
                }
                this.isLoading = false;
              });
              return;
            }
            alert(response.message || 'Error al crear la playa');
            this.isLoading = false;
          },
          error: (error) => {
            console.error('Error creating playa:', error);
            const errorMessage = error.error?.message || 'Error al crear la playa';
            alert(errorMessage);
            this.isLoading = false;
          }
        });
    }
  }

  // Verificar si el usuario es admin
  isAdmin(): boolean {
    return this.currentUser?.tipo === 'admin';
  }

  // Métodos para eliminar playa
  openDeletePlayaModal(playa: any) {
    this.playaToDelete = playa;
    this.deleteConfirmationText = '';
    this.showDeleteModal = true;
  }

  closeDeleteModal() {
    this.showDeleteModal = false;
    this.playaToDelete = null;
    this.deleteConfirmationText = '';
  }

  confirmDeletePlaya() {
    if (this.deleteConfirmationText !== this.playaToDelete?.nombre) {
      return;
    }

    this.isDeletingPlaya = true;
    
    this.http.delete(`${environment.apiBaseUrl}/playas/${this.playaToDelete.id_playa}`)
      .subscribe({
        next: (response: any) => {
          if (response.success) {
            this.loadPlayas(); // Recargar la lista
            this.closeDeleteModal();
          } else {
            alert(response.message || 'Error al eliminar la playa');
          }
          this.isDeletingPlaya = false;
        },
        error: (error) => {
          console.error('Error deleting playa:', error);
          const errorMessage = error.error?.message || 'Error al eliminar la playa';
          alert(errorMessage);
          this.isDeletingPlaya = false;
        }
      });
  }

  // Verificar si un campo es inválido y ha sido tocado
  isFieldInvalid(fieldName: string): boolean {
    const field = this.playaForm.get(fieldName);
    return !!(field && field.invalid && (field.dirty || field.touched));
  }

  // Obtener número de playas abiertas
  getPlayasAbiertas(): number {
    return this.playas.filter(playa => playa.estado === 'abierto').length;
  }

  /** Opened and closed earlier today; on another day it is started anew. */
  private wasOpenToday(playa: any): boolean {
    return (
      !!playa.horaCerrado && limaDay(playa.horaAbierto) === limaDay(Date.now())
    );
  }

  // Determinar el texto del botón según el estado de la playa
  getPlayaButtonText(playa: any): string {
    if (playa.estado === 'abierto') {
      return 'Ir a Playa';
    } else if (this.wasOpenToday(playa)) {
      // Si ya fue abierta y cerrada hoy
      return 'Volver a Abrir';
    } else {
      // Primera vez en el día
      return 'Iniciar Playa';
    }
  }

  // Determinar la clase CSS del botón según el estado
  getPlayaButtonClass(playa: any): string {
    if (playa.estado === 'abierto') {
      return 'w-full bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 text-white font-semibold py-3 px-4 rounded-lg transition-all duration-300 transform hover:scale-105 shadow-lg hover:shadow-xl';
    } else if (this.wasOpenToday(playa)) {
      return 'w-full bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white font-semibold py-3 px-4 rounded-lg transition-all duration-300 transform hover:scale-105 shadow-lg hover:shadow-xl';
    } else {
      return 'w-full bg-blue-700 hover:bg-blue-800 text-white font-semibold py-3 px-4 rounded-lg transition-all duration-300 transform hover:scale-105 shadow-lg hover:shadow-xl';
    }
  }

  // Determinar el ícono del botón según el estado
  getPlayaButtonIcon(playa: any): string {
    if (playa.estado === 'abierto') {
      return 'M13 10V3L4 14h7v7l9-11h-7z'; // Icono de ir/entrar
    } else if (this.wasOpenToday(playa)) {
      return 'M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15'; // Icono de reiniciar
    } else {
      return 'M13 10V3L4 14h7v7l9-11h-7z'; // Icono de iniciar
    }
  }

  // Manejar la acción del botón según el estado de la playa
  handlePlayaAction(playa: any) {
    if (playa.estado === 'abierto') {
      // Si está abierta, solo navegar
      this.irAPlaya(playa);
    } else {
      // Si está cerrada, abrir primero
      this.abrirPlaya(playa);
    }
  }

  // Navegar a la playa sin abrirla (cuando ya está abierta)
  irAPlaya(selectedPlaya: any) {
    this.currentPlayaService.setCurrentPlaya(selectedPlaya);
    this.router.navigate(['/playa', selectedPlaya.nombre]);
  }
}





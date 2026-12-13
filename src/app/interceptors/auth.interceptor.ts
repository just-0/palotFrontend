import { Injectable } from '@angular/core';
import {
  HttpInterceptor,
  HttpRequest,
  HttpHandler,
  HttpEvent,
  HttpErrorResponse,
} from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { Router } from '@angular/router';
import { LoginService } from '../services/login.service';

@Injectable()
export class AuthInterceptor implements HttpInterceptor {
  constructor(private loginService: LoginService, private router: Router) {}

  intercept(req: HttpRequest<any>, next: HttpHandler): Observable<HttpEvent<any>> {
    const isAuthCall = req.url.includes('/login') || req.url.includes('/auth');

    let handled = req;
    if (!isAuthCall) {
      const token = this.loginService.getToken();
      if (token) {
        handled = req.clone({
          setHeaders: { Authorization: `Bearer ${token}` },
        });
      }
    }

    return next.handle(handled).pipe(
      catchError((error: HttpErrorResponse) => {
        // Token ausente/expirado/ inválido: cerrar sesión y volver al login,
        // en vez de dejar la pantalla vacía sin explicación.
        if (error.status === 401 && !isAuthCall) {
          this.loginService.logout();
          this.router.navigate(['/auth/login']);
        }
        return throwError(() => error);
      })
    );
  }
}

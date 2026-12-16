import { HttpClient } from '@angular/common/http';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { of } from 'rxjs';

import { ShowPlayasComponent } from './show-playas.component';
import { CurrentPlayaService } from '../../../services/current-playa.service';
import { LoginService } from '../../../services/login.service';
import { ShowPlayasService } from '../../../services/show-playas.service';

describe('ShowPlayasComponent', () => {
  function create(navigation: any) {
    TestBed.configureTestingModule({
      declarations: [ShowPlayasComponent],
      imports: [CommonModule, FormsModule, ReactiveFormsModule],
      providers: [
        { provide: ShowPlayasService, useValue: { getPlayas: () => of([]) } },
        { provide: CurrentPlayaService, useValue: {} },
        { provide: LoginService, useValue: { getCurrentUser: () => null } },
        { provide: HttpClient, useValue: {} },
        { provide: Router, useValue: { getCurrentNavigation: () => navigation } },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    });
    const fixture = TestBed.createComponent(ShowPlayasComponent);
    fixture.detectChanges();
    return fixture;
  }
  const extras = { state: { notice: 'El día se cerró.' } };

  it('shows why the cashier was sent here', () => {
    const page = create({ trigger: 'imperative', extras }).nativeElement as HTMLElement;
    expect(page.querySelector('[role="status"]')!.textContent).toContain('El día se cerró.');
  });

  it('does not repeat it when coming back with the browser', () => {
    const page = create({ trigger: 'popstate', extras }).nativeElement as HTMLElement;
    expect(page.querySelector('[role="status"]')).toBeNull();
  });

  it('says "Volver a Abrir" only for a playa opened and closed the same day', () => {
    const component = create(null).componentInstance;
    const now = new Date().toISOString();
    const before = new Date(Date.now() - 48 * 3_600_000).toISOString();
    expect(component.getPlayaButtonText({ estado: 'cerrado', horaAbierto: now, horaCerrado: now })).toBe('Volver a Abrir');
    expect(component.getPlayaButtonText({ estado: 'cerrado', horaAbierto: before, horaCerrado: before })).toBe('Iniciar Playa');
    expect(component.getPlayaButtonText({ estado: 'cerrado', horaAbierto: null, horaCerrado: null })).toBe('Iniciar Playa');
  });
});

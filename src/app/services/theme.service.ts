import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

// Class that disables every CSS transition while the theme flips (see styles.css).
const SWITCHING_CLASS = 'theme-switching';

@Injectable({
  providedIn: 'root'
})
export class ThemeService {
  private isDarkMode = new BehaviorSubject<boolean>(false);
  public isDarkMode$ = this.isDarkMode.asObservable();

  constructor() {
    this.initializeTheme();
  }

  private initializeTheme() {
    // Use the saved preference if there is one; otherwise start in light mode.
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme) {
      const isDark = savedTheme === 'dark';
      this.isDarkMode.next(isDark);
      this.applyTheme(isDark);
    } else {
      this.isDarkMode.next(false);
      this.applyTheme(false);
      localStorage.setItem('theme', 'light');
    }
  }

  private applyTheme(isDark: boolean) {
    document.documentElement.classList.toggle('dark', isDark);
    document.body.classList.toggle('dark', isDark);
  }

  toggleTheme() {
    this.setDarkMode(!this.isDarkMode.value);
  }

  setDarkMode(isDark: boolean) {
    const root = document.documentElement;

    // Dark mode restyles hundreds of elements, each with its own transition
    // (or none). Letting them animate shows frames that mix both themes, so
    // the switch is made instant: transitions off, flip, commit, back on.
    root.classList.add(SWITCHING_CLASS);

    this.isDarkMode.next(isDark);
    this.applyTheme(isDark);
    localStorage.setItem('theme', isDark ? 'dark' : 'light');

    // Reading a computed style forces the new colours to be committed now,
    // while transitions are still disabled.
    void window.getComputedStyle(root).opacity;

    // Two frames: the first one also paints whatever Angular re-renders in
    // response to isDarkMode$ after this method returns.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => root.classList.remove(SWITCHING_CLASS))
    );
  }

  getCurrentTheme(): boolean {
    return this.isDarkMode.value;
  }
}

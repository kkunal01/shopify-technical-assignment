if (!customElements.get('multipurpose-listing')) {
  class MultipurposeListing extends HTMLElement {
    connectedCallback() {
      if (this.dataset.initialized === 'true') return;
      this.dataset.initialized = 'true';

      this.sliderEnabled = this.dataset.sliderEnabled === 'true';
      if (!this.sliderEnabled) return;

      this.track = this.querySelector('[data-ml-track]');
      this.prevBtn = this.querySelector('[data-ml-prev]');
      this.nextBtn = this.querySelector('[data-ml-next]');
      this.controlsWrapper = this.querySelector('.ml-controls');
      this.statusRegion = this.querySelector('[data-ml-status]');

      if (!this.track) return;

      this.hasUserInteracted = false;
      this.lastAnnouncedIndex = null;
      this.scrollDebounceId = null;
      this.rafPending = false;

      this.handlePrevClick = () => this.step(-1);
      this.handleNextClick = () => this.step(1);
      this.handleKeyDown = (event) => this.onKeyDown(event);
      this.handleUserInteraction = () => {
        this.hasUserInteracted = true;
      };
      this.handleScroll = () => this.onScroll();
      this.handleScrollEnd = () => this.onScrollSettled();

      if (this.prevBtn) {
        this.prevBtn.addEventListener('click', this.handlePrevClick);
      }
      if (this.nextBtn) {
        this.nextBtn.addEventListener('click', this.handleNextClick);
      }

      this.track.addEventListener('keydown', this.handleKeyDown);
      this.track.addEventListener('pointerdown', this.handleUserInteraction, { passive: true });
      this.track.addEventListener('touchstart', this.handleUserInteraction, { passive: true });
      this.track.addEventListener('wheel', this.handleUserInteraction, { passive: true });
      this.track.addEventListener('scroll', this.handleScroll, { passive: true });

      if ('onscrollend' in window) {
        this.track.addEventListener('scrollend', this.handleScrollEnd);
      }

      this.resizeObserver = new ResizeObserver(() => this.updateControls());
      this.resizeObserver.observe(this.track);

      this.updateControls();
    }

    disconnectedCallback() {
      if (this.prevBtn) this.prevBtn.removeEventListener('click', this.handlePrevClick);
      if (this.nextBtn) this.nextBtn.removeEventListener('click', this.handleNextClick);
      if (this.track) {
        this.track.removeEventListener('keydown', this.handleKeyDown);
        this.track.removeEventListener('pointerdown', this.handleUserInteraction);
        this.track.removeEventListener('touchstart', this.handleUserInteraction);
        this.track.removeEventListener('wheel', this.handleUserInteraction);
        this.track.removeEventListener('scroll', this.handleScroll);
        if ('onscrollend' in window) {
          this.track.removeEventListener('scrollend', this.handleScrollEnd);
        }
      }
      if (this.resizeObserver) this.resizeObserver.disconnect();
      if (this.scrollDebounceId) clearTimeout(this.scrollDebounceId);
    }

    getCards() {
      return Array.from(this.track.querySelectorAll('[data-ml-card]'));
    }

    getStepDistance() {
      const cards = this.getCards();
      if (cards.length === 0) return this.track.clientWidth * 0.8;

      const styles = getComputedStyle(this.track);
      const gap = parseFloat(styles.columnGap || styles.gap || '16') || 16;
      const cardWidth = cards[0].getBoundingClientRect().width;
      const stepUnit = cardWidth + gap;

      // Scroll by visible page width minus one partial card peek for smooth orientation
      const visibleCount = Math.max(1, Math.floor((this.track.clientWidth + gap) / stepUnit));
      return Math.max(stepUnit, visibleCount * stepUnit);
    }

    step(direction) {
      this.hasUserInteracted = true;
      const distance = this.getStepDistance() * direction;
      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.track.scrollBy({
        left: distance,
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    }

    onKeyDown(event) {
      if (event.target !== this.track) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        this.step(1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        this.step(-1);
      }
    }

    onScroll() {
      if (!this.rafPending) {
        this.rafPending = true;
        requestAnimationFrame(() => {
          this.rafPending = false;
          this.updateControls();
        });
      }

      if (!('onscrollend' in window)) {
        if (this.scrollDebounceId) clearTimeout(this.scrollDebounceId);
        this.scrollDebounceId = setTimeout(() => this.onScrollSettled(), 150);
      }
    }

    onScrollSettled() {
      this.updateControls();
      this.announceVisibleSlide();
    }

    updateControls() {
      const maxScroll = Math.max(0, this.track.scrollWidth - this.track.clientWidth);
      const hasOverflow = maxScroll > 2;

      if (this.controlsWrapper) {
        this.controlsWrapper.hidden = !hasOverflow;
      }

      if (!this.prevBtn || !this.nextBtn) return;

      const atStart = this.track.scrollLeft <= 2;
      const atEnd = this.track.scrollLeft >= maxScroll - 2;

      const prevWasFocused = document.activeElement === this.prevBtn;
      const nextWasFocused = document.activeElement === this.nextBtn;

      this.prevBtn.disabled = !hasOverflow || atStart;
      this.nextBtn.disabled = !hasOverflow || atEnd;

      // Redirect focus to the opposite active button if the focused button disables
      if (prevWasFocused && this.prevBtn.disabled && !this.nextBtn.disabled) {
        this.nextBtn.focus();
      } else if (nextWasFocused && this.nextBtn.disabled && !this.prevBtn.disabled) {
        this.prevBtn.focus();
      }
    }

    announceVisibleSlide() {
      if (!this.hasUserInteracted || !this.statusRegion) return;

      const cards = this.getCards();
      if (cards.length === 0) return;

      const trackLeft = this.track.getBoundingClientRect().left;
      let closestIndex = 1;
      let smallestDistance = Infinity;

      cards.forEach((card, idx) => {
        const dist = Math.abs(card.getBoundingClientRect().left - trackLeft);
        if (dist < smallestDistance) {
          smallestDistance = dist;
          closestIndex = idx + 1;
        }
      });

      if (closestIndex !== this.lastAnnouncedIndex) {
        this.lastAnnouncedIndex = closestIndex;
        this.statusRegion.textContent = `Showing item ${closestIndex} of ${cards.length}`;
      }
    }
  }

  customElements.define('multipurpose-listing', MultipurposeListing);
}

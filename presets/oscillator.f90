! Damped harmonic oscillator: a mass on a spring with friction.
! Compile: gfortran -std=f2018 (free form)
!
!   x'' + c x' + k x = 0,   x(0) = 1, v(0) = 0
!
! Integrated with semi-implicit (symplectic) Euler. The error shrinks in
! proportion to dt, so halving dt roughly halves the error.
! Output columns: t x v
program oscillator
  implicit none
  double precision :: x, v, t, dt, k, c, a
  integer :: i
  ! ---- parameters you can edit --------------------------------------
  k  = 4.0d0    ! spring stiffness / mass
  c  = 0.3d0    ! damping / mass
  dt = 0.05d0   ! time step
  ! -------------------------------------------------------------------
  x = 1.0d0; v = 0.0d0; t = 0.0d0
  print '(a)', '# t x v'
  do i = 0, 400
    print '(3es14.6)', t, x, v
    a = -k*x - c*v
    v = v + a*dt
    x = x + v*dt
    t = t + dt
  end do
end program

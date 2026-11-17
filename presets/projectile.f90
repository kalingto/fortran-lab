! Projectile motion with quadratic air drag.
! Compile: gfortran -std=f2018 (free form)
!
!   dv/dt = -g*yhat - (k/m) |v| v
!
! Integrated with classic 4th-order Runge-Kutta (RK4) until the projectile
! lands (y < 0). The last row is interpolated to y = 0.
! Output columns: t x y vx vy
program projectile
  implicit none
  integer, parameter :: dp = kind(1.0d0)
  real(dp), parameter :: pi = 3.141592653589793_dp
  ! ---- parameters you can edit --------------------------------------
  real(dp), parameter :: g     = 9.81_dp    ! gravity, m/s^2
  real(dp), parameter :: kdrag = 0.002_dp   ! drag coefficient / mass, 1/m
  real(dp), parameter :: speed = 50.0_dp    ! launch speed, m/s
  real(dp), parameter :: angle = 45.0_dp    ! launch angle, degrees
  real(dp), parameter :: dt    = 0.01_dp    ! time step, s
  integer,  parameter :: maxsteps = 100000
  ! -------------------------------------------------------------------
  real(dp) :: s(4), snew(4), t, frac
  integer :: i

  t = 0.0_dp
  s = [0.0_dp, 0.0_dp, speed*cos(angle*pi/180.0_dp), speed*sin(angle*pi/180.0_dp)]

  print '(a)', '# t x y vx vy'
  print '(5es23.15)', t, s

  do i = 1, maxsteps
    call rk4(s, dt, snew)
    if (snew(2) < 0.0_dp) then
      ! linear interpolation to the ground
      frac = s(2) / (s(2) - snew(2))
      snew = s + frac*(snew - s)
      snew(2) = 0.0_dp
      print '(5es23.15)', t + frac*dt, snew
      exit
    end if
    s = snew
    t = t + dt
    print '(5es23.15)', t, s
  end do

contains

  pure function deriv(st) result(d)
    real(dp), intent(in) :: st(4)   ! x, y, vx, vy
    real(dp) :: d(4), v
    v = sqrt(st(3)**2 + st(4)**2)
    d(1) = st(3)
    d(2) = st(4)
    d(3) = -kdrag*v*st(3)
    d(4) = -g - kdrag*v*st(4)
  end function deriv

  pure subroutine rk4(st, h, out)
    real(dp), intent(in)  :: st(4), h
    real(dp), intent(out) :: out(4)
    real(dp) :: k1(4), k2(4), k3(4), k4(4)
    k1 = deriv(st)
    k2 = deriv(st + 0.5_dp*h*k1)
    k3 = deriv(st + 0.5_dp*h*k2)
    k4 = deriv(st + h*k3)
    out = st + h*(k1 + 2.0_dp*k2 + 2.0_dp*k3 + k4)/6.0_dp
  end subroutine rk4

end program projectile

! Planar three-body problem: the "figure-eight" orbit
! (Chenciner & Montgomery 2000; initial conditions from Moore 1993 / Simo).
! Compile: gfortran -std=f2018 (free form)
!
! Units: G = 1, all masses = 1. Integrated with classic 4th-order Runge-Kutta.
! Total energy is conserved by the physics, so its drift measures the error.
! The exact energy for these initial conditions is about -1.2871.
! Output columns: t x1 y1 x2 y2 x3 y3 energy
program threebody
  implicit none
  integer, parameter :: dp = kind(1.0d0)
  integer, parameter :: n = 3
  ! ---- parameters you can edit --------------------------------------
  real(dp), parameter :: dt     = 0.001_dp  ! time step
  real(dp), parameter :: tend   = 6.3259_dp ! one period of the figure-eight
  integer,  parameter :: every  = 10        ! print every N steps
  real(dp), parameter :: soft   = 0.0_dp    ! softening length (0 = exact gravity)
  ! -------------------------------------------------------------------
  real(dp) :: pos(2, n), vel(2, n), mass(n), t
  integer :: step, nsteps

  mass = 1.0_dp
  pos(:, 1) = [ 0.97000436_dp, -0.24308753_dp]
  pos(:, 2) = [-0.97000436_dp,  0.24308753_dp]
  pos(:, 3) = [ 0.0_dp,         0.0_dp       ]
  vel(:, 3) = [-0.93240737_dp, -0.86473146_dp]
  vel(:, 1) = -0.5_dp*vel(:, 3)
  vel(:, 2) = -0.5_dp*vel(:, 3)

  nsteps = nint(tend/dt)
  t = 0.0_dp
  print '(a)', '# t x1 y1 x2 y2 x3 y3 energy'
  call report()
  do step = 1, nsteps
    call rk4_step(pos, vel, dt)
    t = t + dt
    if (mod(step, every) == 0 .or. step == nsteps) call report()
  end do

contains

  subroutine report()
    print '(8es23.15)', t, pos(:, 1), pos(:, 2), pos(:, 3), energy(pos, vel)
  end subroutine report

  pure function accel(p) result(a)
    real(dp), intent(in) :: p(2, n)
    real(dp) :: a(2, n), r(2), d3
    integer :: i, j
    a = 0.0_dp
    do i = 1, n
      do j = i + 1, n
        r = p(:, j) - p(:, i)
        d3 = (sum(r**2) + soft**2)**1.5_dp
        a(:, i) = a(:, i) + mass(j)*r/d3
        a(:, j) = a(:, j) - mass(i)*r/d3
      end do
    end do
  end function accel

  pure function energy(p, v) result(e)
    real(dp), intent(in) :: p(2, n), v(2, n)
    real(dp) :: e
    integer :: i, j
    e = 0.0_dp
    do i = 1, n
      e = e + 0.5_dp*mass(i)*sum(v(:, i)**2)
      do j = i + 1, n
        e = e - mass(i)*mass(j)/sqrt(sum((p(:, j) - p(:, i))**2) + soft**2)
      end do
    end do
  end function energy

  pure subroutine rk4_step(p, v, h)
    real(dp), intent(inout) :: p(2, n), v(2, n)
    real(dp), intent(in) :: h
    real(dp), dimension(2, n) :: kp1, kp2, kp3, kp4, kv1, kv2, kv3, kv4
    kp1 = v;                 kv1 = accel(p)
    kp2 = v + 0.5_dp*h*kv1;  kv2 = accel(p + 0.5_dp*h*kp1)
    kp3 = v + 0.5_dp*h*kv2;  kv3 = accel(p + 0.5_dp*h*kp2)
    kp4 = v + h*kv3;         kv4 = accel(p + h*kp3)
    p = p + h*(kp1 + 2.0_dp*kp2 + 2.0_dp*kp3 + kp4)/6.0_dp
    v = v + h*(kv1 + 2.0_dp*kv2 + 2.0_dp*kv3 + kv4)/6.0_dp
  end subroutine rk4_step

end program threebody

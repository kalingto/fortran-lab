! Integer arithmetic where Fortran and Python disagree by default
program intmath
  implicit none
  integer :: a, b, i
  integer :: vals(6) = [7, -7, 8, -8, 0, 13]
  do i = 1, size(vals)
    a = vals(i)
    b = 3
    print *, a, b, a / b, mod(a, b), modulo(a, b), a / (-b), mod(a, -b), modulo(a, -b)
    print *, sign(a, -1), sign(a, 1), abs(a), min(a, b, 2), max(a, -b)
  end do
  print *, 2**10, 2**(-1), (-2)**3, 1**(-5), (-1)**(-3), 3**0
  print *, nint(2.5d0), nint(-2.5d0), nint(3.49d0), nint(-0.5d0), int(-2.9d0), int(2.9d0)
  print *, floor(-2.5d0), ceiling(-2.5d0), floor(2.5d0), ceiling(2.5d0)
  print *, huge(1), 17 / 4 * 4 + mod(17, 4)
  print *, dble(7) / 2, real(7, 8) / 2d0, 7 / 2 * 1d0
end program

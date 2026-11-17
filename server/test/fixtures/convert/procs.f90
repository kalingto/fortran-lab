! Subroutines, functions, internal procedures and argument passing
program procs
  implicit none
  integer :: n, calls
  real(8) :: x, y, arr(3), mat(2, 2)
  real(8) :: ext_square
  calls = 0
  x = 1.5d0
  n = 4
  call twice(x, y)
  print *, x, y
  call inc(n)
  call inc(n)
  print *, n
  arr = [1d0, 2d0, 3d0]
  call scale(arr, 2d0)
  print *, arr, norm(arr)
  mat = 1d0
  call fill(mat)
  print *, mat
  n = fact(10)
  print *, n, calls
  print *, ext_square(3d0), unit_vec(arr)
  call ext_swap(x, y)
  print *, x, y
  call counter()
  call counter()
  print *, calls
contains
  subroutine twice(a, b)
    real(8), intent(in) :: a
    real(8), intent(out) :: b
    b = 2 * a
  end subroutine twice
  subroutine inc(k)
    integer, intent(inout) :: k
    k = k + 1
  end subroutine inc
  subroutine scale(v, s)
    real(8), intent(inout) :: v(:)
    real(8), intent(in) :: s
    v = v * s
  end subroutine scale
  subroutine fill(a)
    real(8) :: a(2, 2)
    a(1, 2) = 5d0
    a(2, :) = [7d0, 8d0]
  end subroutine fill
  real(8) function norm(v)
    real(8), intent(in) :: v(:)
    norm = sqrt(sum(v ** 2))
  end function norm
  recursive integer function fact(k) result(f)
    integer, intent(in) :: k
    calls = calls + 1
    if (k <= 1) then
      f = 1
    else
      f = k * fact(k - 1)
    end if
  end function fact
  function unit_vec(v) result(u)
    real(8), intent(in) :: v(3)
    real(8) :: u(3)
    u = v / norm(v)
  end function unit_vec
  subroutine counter()
    calls = calls + 100
  end subroutine counter
end program procs

real(8) function ext_square(z)
  real(8), intent(in) :: z
  ext_square = z * z
end function ext_square

subroutine ext_swap(a, b)
  real(8) :: a, b, tmp
  tmp = a
  a = b
  b = tmp
end subroutine ext_swap

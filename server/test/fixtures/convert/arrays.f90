! Array bounds, sections, whole-array operations and reductions
program arrays
  implicit none
  integer, parameter :: n = 4
  real(8) :: a(n), b(0:n-1), c(-2:2), m(2, 3), t(3, 2), v(3)
  integer :: i, j, k(5)
  do i = 1, n
    a(i) = i * 1.5d0
    b(i - 1) = -i
  end do
  do i = -2, 2
    c(i) = i ** 2
  end do
  do j = 1, 3
    do i = 1, 2
      m(i, j) = 10 * i + j
    end do
  end do
  print *, a
  print *, b
  print *, c
  print *, m
  print *, a(2:3), a(n:1:-1), a(::2), c(-1:)
  print *, m(:, 2), m(2, :)
  print *, sum(a), product(a), maxval(c), minval(b)
  print *, sum(m, dim=1), sum(m, 2)
  print *, size(m), size(m, 1), size(m, 2), shape(m)
  print *, lbound(c), ubound(c), lbound(b, 1), ubound(b, 1)
  t = transpose(m)
  print *, t
  print *, matmul(m, t)
  v = 0d0
  v(1:2) = matmul(m, [1d0, 2d0, 3d0])
  print *, v(1:2), dot_product(a, a)
  k = [(i * i, i = 1, 5)]
  print *, k, count(k > 4), any(k == 9), all(k > 0)
  print *, merge(k, -k, k > 5)
  a = a * 2 - 1
  a(2:3) = 0d0
  print *, a, reshape([1, 2, 3, 4, 5, 6], [2, 3])
  print *, (m(1, j), j = 3, 1, -1), ((m(i, j), i = 1, 2), j = 1, 2)
end program
